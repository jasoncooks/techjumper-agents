import express, { type Request, type Response, type Router } from "express";
import { eq } from "drizzle-orm";
import { eventLogs, messages, ownerMessages, resolveTenantByNumber, tenantRepo } from "@tj/db";
import { verifyTwilioSignature } from "@tj/messaging";
import { ingestInboundSms, ingestMissedCall } from "../engine/ingest.js";
import type { ServerDeps } from "../engine/types.js";

const MISSED_STATUSES = new Set(["no-answer", "busy", "failed", "canceled", "cancelled"]);

function twiml(response: Response, body = "<Response/>"): void {
  response.type("text/xml").send(body);
}

function paramsFromBody(body: unknown): Record<string, string> {
  const source = (body ?? {}) as Record<string, unknown>;
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string") params[key] = value;
  }
  return params;
}

async function tenantForNumber(deps: ServerDeps, number: string | undefined) {
  if (!number) return null;
  const resolved = await resolveTenantByNumber(deps.db, number);
  if (!resolved) return null;
  return tenantRepo(deps.db, resolved.id).getTenant();
}

export function twilioWebhookRouter(deps: ServerDeps): Router {
  const router = express.Router();
  router.use(express.urlencoded({ extended: false }));

  router.use((req: Request, res: Response, next) => {
    const authToken = deps.env.TWILIO_AUTH_TOKEN;
    if (!authToken) return next();
    const signature = req.header("x-twilio-signature") ?? "";
    const base = deps.env.PUBLIC_BASE_URL.replace(/\/$/, "");
    const url = `${base}${req.originalUrl}`;
    if (!verifyTwilioSignature(authToken, url, paramsFromBody(req.body), signature)) {
      return res.status(403).type("text/plain").send("invalid Twilio signature");
    }
    next();
  });

  router.post("/voice", async (req, res) => {
    const params = paramsFromBody(req.body);
    const tenant = await tenantForNumber(deps, params.To ?? params.Called);
    if (tenant && params.From) {
      await ingestMissedCall(deps, { tenant, phone: params.From, callSid: params.CallSid ?? null });
    }
    twiml(res, "<Response><Say>Sorry we missed your call. We will text you shortly.</Say></Response>");
  });

  router.post("/voice-status", async (req, res) => {
    const params = paramsFromBody(req.body);
    const status = params.DialCallStatus ?? params.CallStatus ?? "";
    const forwarded = Boolean(params.ForwardedFrom);
    const completedWithNoDuration =
      params.CallStatus === "completed" && (params.CallDuration === "0" || params.Duration === "0");
    if (MISSED_STATUSES.has(status) || forwarded || completedWithNoDuration) {
      const tenant = await tenantForNumber(deps, params.To ?? params.Called);
      if (tenant && params.From) {
        await ingestMissedCall(deps, { tenant, phone: params.From, callSid: params.CallSid ?? null });
      }
    }
    res.status(204).end();
  });

  router.post("/sms", async (req, res) => {
    const params = paramsFromBody(req.body);
    const tenant = await tenantForNumber(deps, params.To);
    if (!tenant) {
      await deps.db.insert(eventLogs).values({
        tenantId: null,
        level: "warn",
        type: "unrouted_sms",
        message: `inbound sms to unknown number ${params.To ?? "unknown"}`,
        data: { from: params.From ?? null },
      });
      twiml(res);
      return;
    }
    if (params.From) {
      await ingestInboundSms(deps, {
        tenant,
        from: params.From,
        body: params.Body ?? "",
        sid: params.MessageSid ?? null,
      });
    }
    twiml(res);
  });

  router.post("/status", async (req, res) => {
    const params = paramsFromBody(req.body);
    const sid = params.MessageSid;
    if (!sid) {
      res.status(204).end();
      return;
    }
    const [message] = await deps.db.select().from(messages).where(eq(messages.twilioSid, sid)).limit(1);
    const rawStatus = (params.MessageStatus ?? "").toLowerCase();
    const status = rawStatus === "delivered" ? "delivered" : rawStatus === "sent" ? "sent" : rawStatus === "failed" || rawStatus === "undelivered" ? "failed" : null;
    if (!message) {
      if (status) {
        const ownerMessage = await deps.db
          .select()
          .from(ownerMessages)
          .where(eq(ownerMessages.twilioSid, sid))
          .limit(1);
        const ownerRow = ownerMessage[0];
        if (ownerRow) {
          await tenantRepo(deps.db, ownerRow.tenantId).updateOwnerMessageStatus(ownerRow.id, status);
        }
      }
      res.status(204).end();
      return;
    }
    const repo = tenantRepo(deps.db, message.tenantId);
    if (status) await repo.updateMessage(message.id, { status });
    if (status === "failed") {
      await repo.logEvent("error", "sms_failed", `message ${sid} failed`, {
        errorCode: params.ErrorCode ?? null,
      });
    }
    res.status(204).end();
  });

  return router;
}
