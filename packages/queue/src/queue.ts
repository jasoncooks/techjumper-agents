import { and, eq, lt, lte, or, sql } from "drizzle-orm";
import { eventLogs, jobs, type Database } from "@tj/db";

export type JobRow = typeof jobs.$inferSelect;

export interface EnqueueInput {
  type: string;
  payload: Record<string, unknown>;
  tenantId?: string | null;
  idempotencyKey?: string | null;
  runAt?: Date;
  maxAttempts?: number;
}

export interface EnqueueResult {
  id: number | null;
  enqueued: boolean;
}

export async function enqueue(db: Database, input: EnqueueInput): Promise<EnqueueResult> {
  const rows = await db
    .insert(jobs)
    .values({
      type: input.type,
      payload: input.payload,
      tenantId: input.tenantId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      runAt: input.runAt ?? new Date(),
      maxAttempts: input.maxAttempts ?? 5,
      status: "queued",
    })
    .onConflictDoNothing({ target: jobs.idempotencyKey })
    .returning({ id: jobs.id });
  const row = rows[0];
  return { id: row?.id ?? null, enqueued: Boolean(row) };
}

export type JobResult = void | { rescheduleAt?: Date };

export type JobHandler = (job: JobRow) => Promise<JobResult>;

export interface WorkerOptions {
  db: Database;
  handlers: Record<string, JobHandler>;
  workerId?: string;
  pollMs?: number;
}

function workerIdentity(workerId?: string): string {
  return workerId ?? `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function claimNextJob(db: Database, workerId: string): Promise<JobRow | null> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - 5 * 60 * 1000);
    const [candidate] = await tx
      .select()
      .from(jobs)
      .where(
        or(
          and(eq(jobs.status, "queued"), lte(jobs.runAt, now)),
          and(eq(jobs.status, "running"), lt(jobs.lockedAt, staleBefore)),
        ),
      )
      .orderBy(jobs.runAt, jobs.id)
      .limit(1)
      .for("update", { skipLocked: true });

    if (!candidate) return null;

    const [claimed] = await tx
      .update(jobs)
      .set({
        status: "running",
        lockedAt: now,
        lockedBy: workerId,
        updatedAt: now,
        ...(candidate.status === "running" ? { attempts: candidate.attempts + 1 } : {}),
      })
      .where(eq(jobs.id, candidate.id))
      .returning();
    return claimed ?? null;
  });
}

function backoffMs(attempts: number): number {
  const base = Math.min(300_000, 2000 * 2 ** Math.max(0, attempts - 1));
  const jitter = 0.5 + Math.random();
  return Math.round(Math.min(300_000, base * jitter));
}

export async function processNextJob(db: Database, handlers: Record<string, JobHandler>, workerId: string): Promise<boolean> {
  const job = await claimNextJob(db, workerId);
  if (!job) return false;

  try {
    const handler = handlers[job.type];
    if (!handler) throw new Error(`no handler registered for job type ${job.type}`);
    const result = await handler(job);
    if (result && result.rescheduleAt) {
      await db
        .update(jobs)
        .set({
          status: "queued",
          runAt: result.rescheduleAt,
          lockedAt: null,
          lockedBy: null,
          updatedAt: new Date(),
        })
        .where(eq(jobs.id, job.id));
    } else {
      await db
        .update(jobs)
        .set({ status: "done", lockedAt: null, lockedBy: null, updatedAt: new Date() })
        .where(eq(jobs.id, job.id));
    }
  } catch (error) {
    const attempts = job.attempts + 1;
    const message = error instanceof Error ? error.message : String(error);
    const now = new Date();
    if (attempts >= job.maxAttempts) {
      await db
        .update(jobs)
        .set({
          status: "dead",
          attempts,
          lastError: message,
          lockedAt: null,
          lockedBy: null,
          updatedAt: now,
        })
        .where(eq(jobs.id, job.id));
      await db.insert(eventLogs).values({
        tenantId: job.tenantId,
        level: "error",
        type: "job_dead",
        message: `Job ${job.type} failed ${attempts} times: ${message}`,
        data: { jobId: job.id, payload: job.payload },
      });
    } else {
      await db
        .update(jobs)
        .set({
          status: "queued",
          attempts,
          lastError: message,
          runAt: new Date(now.getTime() + backoffMs(attempts)),
          lockedAt: null,
          lockedBy: null,
          updatedAt: now,
        })
        .where(eq(jobs.id, job.id));
    }
  }
  return true;
}

export async function drain(
  db: Database,
  options: { handlers: Record<string, JobHandler>; workerId?: string; maxIterations?: number },
): Promise<number> {
  const workerId = workerIdentity(options.workerId);
  const maxIterations = options.maxIterations ?? 10_000;
  let processed = 0;
  while (processed < maxIterations) {
    const worked = await processNextJob(db, options.handlers, workerId);
    if (!worked) break;
    processed += 1;
  }
  return processed;
}

export interface RunningWorker {
  stop: () => Promise<void>;
  workerId: string;
}

export function startWorker(options: WorkerOptions): RunningWorker {
  const workerId = workerIdentity(options.workerId);
  const pollMs = options.pollMs ?? 1000;
  let running = true;

  const loop = (async () => {
    while (running) {
      let worked = false;
      try {
        worked = await processNextJob(options.db, options.handlers, workerId);
      } catch (error) {
        console.error("worker iteration failed", error);
      }
      if (!worked && running) {
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    }
  })();

  return {
    workerId,
    stop: async () => {
      running = false;
      await loop;
    },
  };
}

export async function queuedCount(db: Database): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(jobs)
    .where(eq(jobs.status, "queued"));
  return row?.count ?? 0;
}
