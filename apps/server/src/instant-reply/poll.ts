import { sql } from "drizzle-orm";
import { tenantRepo } from "@tj/db";
import { enqueue } from "@tj/queue";
import { ensureConnectors } from "../connectors/runtime.js";
import type { ServerDeps } from "../engine/types.js";
import { ingestInboundEmail } from "./email-ingest.js";

export async function scheduleEmailPolls(deps: ServerDeps, now = new Date()): Promise<number> {
  const intervalMs = deps.env.EMAIL_POLL_INTERVAL_SECONDS * 1000;
  const bucket = Math.floor(now.getTime() / intervalMs);
  const result = await deps.db.execute<{ id: string; tenant_id: string }>(sql`
    select ec.id, ec.tenant_id
    from email_connections ec
    join tenants t on t.id = ec.tenant_id
    where ec.provider <> 'forwarding'
      and ec.status = 'connected'
      and t.status in ('live', 'shadow')
      and exists (
        select 1 from tenant_agents ta
        where ta.tenant_id = ec.tenant_id
          and ta.agent_id = 'instant-reply'
          and ta.enabled = true
      )
  `);
  let count = 0;
  for (const row of result.rows) {
    const enqueued = await enqueue(deps.db, {
      type: "email_poll",
      tenantId: row.tenant_id,
      idempotencyKey: `email-poll:${row.id}:${bucket}`,
      payload: { tenantId: row.tenant_id, connectionId: row.id },
    });
    if (enqueued.enqueued) count += 1;
  }
  return count;
}

export async function handleEmailPoll(
  deps: ServerDeps,
  payload: { tenantId: string; connectionId: string },
): Promise<void> {
  const repo = tenantRepo(deps.db, payload.tenantId);
  try {
    const tenant = await repo.getTenant();
    if (!tenant) return;
    const connection = await repo.getEmailConnection(payload.connectionId);
    if (!connection || connection.status !== "connected" || connection.provider === "forwarding") return;

    const source = await ensureConnectors(deps).emailSource(connection);
    const startedAt = deps.now ? deps.now() : new Date();
    const { emails, state } = await source.fetchNew((connection.syncState ?? {}) as Record<string, unknown>);
    for (const email of emails) {
      await ingestInboundEmail(deps, tenant, connection, email);
    }
    await repo.updateEmailConnection(connection.id, {
      syncState: state as Record<string, unknown>,
      lastSyncAt: startedAt,
      lastError: null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await repo.updateEmailConnection(payload.connectionId, { lastError: message });
    await repo.logEvent("error", "email_poll_failed", "email poll failed", {
      connectionId: payload.connectionId,
      error: message,
    });
  }
}
