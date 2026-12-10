import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { isInQuietHours, nextQuietHoursEnd, normalizeSmsText } from "@tj/core";
import { phoneNumbers, tenantRepo, type TenantRow } from "@tj/db";
import { enqueue, type JobRow, checkAndConsumeRateLimit } from "@tj/queue";
import { loadConfig, normalizePhone } from "./common.js";
import type { ServerDeps } from "./types.js";

export const sendPayloadSchema = z.object({
  to: z.string().min(1),
  body: z.string().min(1),
  conversationId: z.string().uuid().optional(),
  kind: z.enum(["lead", "owner"]).default("lead"),
  leadInitiated: z.boolean().default(false),
  recordMessage: z.boolean().default(true),
  sender: z.enum(["agent", "owner", "system"]).optional(),
  agentId: z.string().optional(),
  bypassSuppression: z.boolean().default(false),
});

export type SendPayload = z.infer<typeof sendPayloadSchema>;

export interface EnqueueSendOptions {
  tenantId: string;
  to: string;
  body: string;
  conversationId?: string;
  kind?: "lead" | "owner";
  leadInitiated?: boolean;
  recordMessage?: boolean;
  sender?: "agent" | "owner" | "system";
  agentId?: string | null;
  bypassSuppression?: boolean;
  idempotencyKey?: string;
}

export async function enqueueSend(deps: ServerDeps, options: EnqueueSendOptions): Promise<void> {
  await enqueue(deps.db, {
    type: "send_sms",
    tenantId: options.tenantId,
    idempotencyKey: options.idempotencyKey ?? null,
    payload: {
      to: options.to,
      body: options.body,
      conversationId: options.conversationId,
      kind: options.kind ?? "lead",
      leadInitiated: options.leadInitiated ?? false,
      recordMessage: options.recordMessage ?? true,
      sender: options.sender,
      agentId: options.agentId ?? undefined,
      bypassSuppression: options.bypassSuppression ?? false,
    } satisfies SendPayload,
  });
}

export async function sendOwnerAlert(
  deps: ServerDeps,
  tenant: TenantRow,
  body: string,
  options: { idempotencyKey?: string } = {},
): Promise<void> {
  for (const mobile of tenant.ownerMobiles) {
    await enqueueSend(deps, {
      tenantId: tenant.id,
      to: mobile,
      body,
      kind: "owner",
      recordMessage: false,
      sender: "system",
      idempotencyKey: options.idempotencyKey ? `${options.idempotencyKey}:${mobile}` : undefined,
    });
  }
}

export async function handleSendSms(deps: ServerDeps, job: JobRow): Promise<void | { rescheduleAt?: Date }> {
  const payload = sendPayloadSchema.parse(job.payload);
  const repo = tenantRepo(deps.db, job.tenantId ?? "");
  const tenant = await repo.getTenant();
  if (!tenant) throw new Error("send job has no tenant");
  const config = await loadConfig(repo, tenant);
  const now = deps.now ? deps.now() : new Date();

  if (!payload.bypassSuppression && payload.kind !== "owner") {
    const contact = await repo.findContactByPhone(payload.to);
    if (contact?.optedOut) {
      await repo.logEvent("info", "send_skipped_opt_out", `skipped outbound to opted-out contact ${payload.to}`);
      return;
    }

    if (isInQuietHours(now, config.quietHours, tenant.timezone)) {
      const leadInitiatedAllowed = payload.leadInitiated && (config.quietHours.allowLeadInitiated ?? true);
      if (!leadInitiatedAllowed) {
        return { rescheduleAt: nextQuietHoursEnd(now, config.quietHours, tenant.timezone) };
      }
    }

    const limit = await checkAndConsumeRateLimit(deps.db, {
      tenantId: tenant.id,
      recipient: payload.to,
      now,
    });
    if (!limit.allowed) {
      return { rescheduleAt: new Date(now.getTime() + limit.retryAfterSeconds * 1000) };
    }
  }

  const [number] = await deps.db
    .select()
    .from(phoneNumbers)
    .where(and(eq(phoneNumbers.tenantId, tenant.id), eq(phoneNumbers.purpose, "main")))
    .limit(1);
  if (!number) throw new Error(`tenant ${tenant.slug} has no main phone number`);

  const normalizedBody = normalizeSmsText(payload.body);
  if (!normalizedBody) {
    await repo.logEvent("warn", "send_empty_body", `skipped outbound sms to ${payload.to} after normalization`, {
      kind: payload.kind,
    });
    return;
  }
  const maxChars = 320;
  const body =
    normalizedBody.length > maxChars ? `${normalizedBody.slice(0, maxChars - 3)}...` : normalizedBody;
  if (body !== normalizedBody) {
    await repo.logEvent("warn", "send_truncated", `truncated outbound sms to ${payload.to} to fit ${maxChars} characters`, {
      kind: payload.kind,
      originalLength: normalizedBody.length,
    });
  }

  const result = await deps.transport.send({
    from: number.e164,
    to: normalizePhone(payload.to),
    body,
    statusCallback: `${deps.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/twilio/status`,
  });

  if (payload.kind === "owner") {
    await repo.addOwnerMessage({
      direction: "outbound",
      sender: payload.sender ?? "system",
      body,
      twilioSid: result.sid,
      status: "sent",
      createdAt: now,
    });
  } else if (payload.recordMessage && payload.conversationId) {
    await repo.addMessage({
      conversationId: payload.conversationId,
      direction: "outbound",
      sender: payload.sender ?? "agent",
      body,
      twilioSid: result.sid,
      status: "sent",
      agentId: payload.agentId ?? null,
      createdAt: now,
    });
  }

  await repo.logEvent("info", "sms_sent", `sent outbound sms to ${payload.to}`, {
    sid: result.sid,
    kind: payload.kind,
  });
}
