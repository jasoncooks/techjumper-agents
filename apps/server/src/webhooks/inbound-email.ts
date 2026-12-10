import express, { type Request, type Response, type Router } from "express";
import { constantTimeEqual, detectAdapter, parseInboundEmail, type InboundEmail } from "@tj/connectors";
import { eventLogs, resolveEmailConnectionByInboundAddress, tenantRepo } from "@tj/db";
import { ingestInboundEmail } from "../instant-reply/email-ingest.js";
import type { ServerDeps } from "../engine/types.js";

function providedSecret(req: Request): string {
  const header = req.header("x-inbound-secret");
  if (header) return header;
  const query = req.query.secret;
  return typeof query === "string" ? query : "";
}

function secretMatches(configured: string | undefined, provided: string): boolean {
  if (!configured) return true;
  return constantTimeEqual(configured, provided);
}

export function inboundEmailRouter(deps: ServerDeps): Router {
  const router = express.Router();
  router.use(express.raw({ type: ["message/rfc822", "application/octet-stream"], limit: "2mb" }));
  router.use(express.json({ type: ["application/json", "application/*+json"], limit: "2mb" }));
  router.use(express.urlencoded({ extended: false, limit: "2mb" }));

  const handler = async (req: Request, res: Response) => {
    if (!secretMatches(deps.env.INBOUND_EMAIL_WEBHOOK_SECRET, providedSecret(req))) {
      await deps.db.insert(eventLogs).values({
        tenantId: null,
        level: "error",
        type: "inbound_email_auth_failed",
        message: "inbound email webhook rejected an invalid or missing secret",
        data: { path: req.path, provider: req.params.provider ?? null },
      });
      res.status(401).json({ error: "invalid inbound email secret" });
      return;
    }

    const pathProvider = typeof req.params.provider === "string" ? req.params.provider : undefined;
    const providerHint = pathProvider ?? (deps.env.INBOUND_EMAIL_PROVIDER !== "auto" ? deps.env.INBOUND_EMAIL_PROVIDER : undefined);
    const isRaw = Buffer.isBuffer(req.body) || (req.header("content-type") ?? "").includes("message/rfc822");
    const adapter = isRaw ? "raw" : detectAdapter(providerHint, req.body);

    let email: InboundEmail;
    try {
      email = await parseInboundEmail(req.body, adapter);
    } catch (error) {
      const message = error instanceof Error ? error.message : "invalid inbound email";
      await deps.db.insert(eventLogs).values({
        tenantId: null,
        level: "error",
        type: "inbound_email_parse_failed",
        message: `inbound email webhook could not parse the payload: ${message}`,
        data: { adapter, provider: pathProvider ?? null },
      });
      res.status(400).json({ error: message });
      return;
    }

    const recipients = email.to.length > 0 ? email.to : [];
    let resolved: Awaited<ReturnType<typeof resolveEmailConnectionByInboundAddress>> = null;
    for (const recipient of recipients) {
      resolved = await resolveEmailConnectionByInboundAddress(deps.db, recipient);
      if (resolved) break;
    }
    if (!resolved) {
      await deps.db.insert(eventLogs).values({
        tenantId: null,
        level: "error",
        type: "unrouted_email",
        message: `inbound email to unknown address ${recipients.join(", ") || "unknown"}`,
        data: { from: email.from.email, subject: email.subject },
      });
      res.status(404).json({ error: "unknown inbound address" });
      return;
    }

    const repo = tenantRepo(deps.db, resolved.tenant.id);
    try {
      const stored = await ingestInboundEmail(deps, resolved.tenant, resolved.connection, email);
      res.status(200).json({ ok: true, id: stored.row.id, duplicate: stored.duplicate });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await repo.logEvent("error", "inbound_email_failed", "inbound email could not be stored", {
        from: email.from.email,
        subject: email.subject,
        error: message,
      });
      res.status(500).json({ error: "could not store inbound email" });
    }
  };

  router.post("/", handler);
  router.post("/:provider", handler);

  return router;
}
