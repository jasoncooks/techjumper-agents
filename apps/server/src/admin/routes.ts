import express, { type Router } from "express";
import { sql } from "drizzle-orm";
import { getNicheTemplate, renderInstantReplySummaryLine, tenantConfigSchema } from "@tj/core";
import { bookings, conversations, eventLogs, inboundEmails, jobs, phoneNumbers, tenantRepo } from "@tj/db";
import { listAgents } from "@tj/registry";
import { and, desc, eq, inArray } from "drizzle-orm";
import { createAdminToken, passwordMatches, requireAdmin } from "./auth.js";
import { runSimulation } from "../simulator.js";
import { createConnectLink } from "../connect/tokens.js";
import { ensureForwardingConnection } from "../instant-reply/email-ingest.js";
import { countInstantReply } from "../instant-reply/summary.js";
import { INBOUND_EMAIL_SAMPLES, runInboundEmailSimulation, type InboundEmailSample } from "../instant-reply/simulate.js";
import { enqueueSend } from "../engine/send.js";
import type { ServerDeps } from "../engine/types.js";

function manifestView(agentId: string) {
  const agent = listAgents().find((candidate) => candidate.manifest.id === agentId);
  return agent?.manifest;
}

export function adminRouter(deps: ServerDeps): Router {
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));

  router.post("/login", (req, res) => {
    if (!deps.env.ADMIN_PASSWORD) {
      res.status(503).json({ error: "admin API disabled: ADMIN_PASSWORD is not set" });
      return;
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!passwordMatches(deps.env, password)) {
      res.status(401).json({ error: "invalid password" });
      return;
    }
    res.json({ token: createAdminToken(deps.env) });
  });

  router.use(requireAdmin(deps.env));

  router.get("/tenants", async (_req, res) => {
    const result = await deps.db.execute<{
      id: string;
      slug: string;
      business_name: string;
      niche: string;
      status: string;
      timezone: string;
      plan: string;
      lead_count: number;
      booking_count: number;
      opted_out_count: number;
      last_activity: string | null;
    }>(sql`
      select t.id, t.slug, t.business_name, t.niche, t.status, t.timezone, t.plan,
        (select count(*)::int from contacts c
          where c.tenant_id = t.id and not (c.phone = any(t.owner_mobiles))) as lead_count,
        (select count(*)::int from bookings b where b.tenant_id = t.id) as booking_count,
        (select count(*)::int from contacts c
          where c.tenant_id = t.id and c.opted_out = true and not (c.phone = any(t.owner_mobiles))) as opted_out_count,
        (select max(m.created_at) from messages m
          join conversations c2 on c2.id = m.conversation_id
          join contacts ct2 on ct2.id = c2.contact_id
          where m.tenant_id = t.id and not (ct2.phone = any(t.owner_mobiles))) as last_activity
      from tenants t
      order by t.created_at asc
    `);
    res.json(
      result.rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        businessName: row.business_name,
        niche: row.niche,
        status: row.status,
        timezone: row.timezone,
        plan: row.plan,
        leadCount: Number(row.lead_count),
        bookingCount: Number(row.booking_count),
        optedOutCount: Number(row.opted_out_count),
        lastActivity: row.last_activity,
      })),
    );
  });

  router.get("/tenant/:id", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const configRow = await repo.getConfig();
    const agentRows = await repo.listAgents();
    const agentMap = new Map(agentRows.map((row) => [row.agentId, row]));
    const template = getNicheTemplate(tenant.niche);
    const numbers = await deps.db.select().from(phoneNumbers).where(eq(phoneNumbers.tenantId, tenant.id));
    const countsResult = await deps.db.execute<{
      lead_count: number;
      booking_count: number;
      opted_out_count: number;
    }>(sql`
      select
        (select count(*)::int from contacts c
          where c.tenant_id = t.id and not (c.phone = any(t.owner_mobiles))) as lead_count,
        (select count(*)::int from bookings b where b.tenant_id = t.id) as booking_count,
        (select count(*)::int from contacts c
          where c.tenant_id = t.id and c.opted_out = true and not (c.phone = any(t.owner_mobiles))) as opted_out_count
      from tenants t
      where t.id = ${tenant.id}
    `);
    const counts = countsResult.rows[0];

    const agents = listAgents().map((agent) => {
      const row = agentMap.get(agent.manifest.id);
      return {
        id: agent.manifest.id,
        name: agent.manifest.name,
        description: agent.manifest.description,
        version: agent.manifest.version,
        requiredTools: agent.manifest.requiredTools,
        channels: agent.manifest.channels,
        stub: agent.manifest.stub ?? false,
        enabled: row ? row.enabled : template.defaultAgents[agent.manifest.id] ?? false,
        settings: row?.settings ?? {},
        defaultSettings: agent.manifest.defaultSettings,
        promptVersion: row?.promptVersion ?? null,
      };
    });
    res.json({
      tenant,
      config: configRow,
      agents,
      numbers,
      counts: {
        leadCount: Number(counts?.lead_count ?? 0),
        bookingCount: Number(counts?.booking_count ?? 0),
        optedOutCount: Number(counts?.opted_out_count ?? 0),
      },
    });
  });

  router.patch("/tenant/:id/config", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const parsed = tenantConfigSchema.safeParse(req.body?.config ?? req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid config", issues: parsed.error.issues });
      return;
    }
    const before = await repo.getConfig();
    const saved = await repo.setConfig(parsed.data);
    await repo.addAudit("admin", "config.update", before?.config ?? null, saved.config);
    res.json(saved);
  });

  router.patch("/tenant/:id/agents/:agentId", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const agentId = req.params.agentId ?? "";
    const agent = listAgents().find((candidate) => candidate.manifest.id === agentId);
    if (!agent) {
      res.status(404).json({ error: "agent not found" });
      return;
    }
    const enabled = typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined;
    let settings: Record<string, unknown> | undefined;
    if (req.body?.settings !== undefined) {
      const parsed = agent.manifest.settingsSchema.safeParse(req.body.settings);
      if (!parsed.success) {
        res.status(400).json({ error: "invalid settings", issues: parsed.error.issues });
        return;
      }
      settings = parsed.data as Record<string, unknown>;
    }
    const before = await repo.getAgent(agentId);
    const row = await repo.setAgent(agentId, {
      ...(enabled === undefined ? {} : { enabled }),
      ...(settings === undefined ? {} : { settings }),
      ...(typeof req.body?.promptVersion === "string" ? { promptVersion: req.body.promptVersion } : {}),
    });
    if (agentId === "instant-reply" && enabled) {
      await ensureForwardingConnection(repo, tenant, deps.env.INBOUND_EMAIL_DOMAIN);
    }
    await repo.addAudit("admin", "agent.update", before, row);
    res.json(row);
  });

  router.post("/tenant/:id/status", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const raw = String(req.body?.status ?? req.body?.action ?? "");
    const status = raw === "pause" || raw === "paused" ? "paused" : raw === "resume" || raw === "live" ? "live" : null;
    if (!status) {
      res.status(400).json({ error: "status must be pause, resume, paused, or live" });
      return;
    }
    const updated = await repo.updateTenant({ status });
    await repo.addAudit("admin", "status.update", { status: tenant.status }, { status });
    res.json(updated);
  });

  router.get("/tenant/:id/conversations", async (req, res) => {
    const result = await deps.db.execute<{
      id: string;
      status: string;
      channel: "sms" | "email";
      source: string | null;
      current_agent: string | null;
      owner_takeover: boolean;
      fields: Record<string, unknown>;
      last_message_at: string | null;
      created_at: string;
      phone: string;
      name: string | null;
      message_count: number;
      booking_status: string | null;
    }>(sql`
      select c.id, c.status, c.channel, c.source, c.current_agent, c.owner_takeover, c.fields, c.last_message_at, c.created_at,
        ct.phone, ct.name,
        (select count(*)::int from messages m where m.conversation_id = c.id) as message_count,
        (select b.status from bookings b where b.conversation_id = c.id order by b.created_at desc limit 1) as booking_status
      from conversations c
      join contacts ct on ct.id = c.contact_id
      join tenants t on t.id = c.tenant_id
      where c.tenant_id = ${req.params.id}
        and not (ct.phone = any(t.owner_mobiles))
      order by coalesce(c.last_message_at, c.created_at) desc
      limit 100
    `);
    res.json(
      result.rows.map((row) => ({
        id: row.id,
        status: row.status,
        channel: row.channel,
        source: row.source,
        currentAgent: row.current_agent,
        ownerTakeover: row.owner_takeover,
        fields: row.fields,
        lastMessageAt: row.last_message_at,
        createdAt: row.created_at,
        phone: row.phone,
        name: row.name,
        messageCount: Number(row.message_count),
        bookingStatus: row.booking_status,
      })),
    );
  });

  router.get(["/tenant/:id/owner-messages", "/tenant/:id/owner-texts"], async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const rows = await repo.getOwnerMessages(500);
    res.json(rows);
  });

  router.get("/conversations/:id", async (req, res) => {
    const [conversation] = await deps.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, req.params.id ?? ""))
      .limit(1);
    if (!conversation) {
      res.status(404).json({ error: "conversation not found" });
      return;
    }
    const repo = tenantRepo(deps.db, conversation.tenantId);
    const contact = await repo.getContact(conversation.contactId);
    const messageRows = await repo.getMessages(conversation.id, 500);
    const bookingRows = await deps.db
      .select()
      .from(bookings)
      .where(and(eq(bookings.tenantId, conversation.tenantId), eq(bookings.conversationId, conversation.id)))
      .orderBy(desc(bookings.createdAt));
    const [formEmailRow] = await deps.db
      .select()
      .from(inboundEmails)
      .where(and(eq(inboundEmails.tenantId, conversation.tenantId), eq(inboundEmails.conversationId, conversation.id)))
      .orderBy(desc(inboundEmails.receivedAt))
      .limit(1);
    const formEmail = formEmailRow
      ? {
          id: formEmailRow.id,
          fromEmail: formEmailRow.fromEmail,
          fromName: formEmailRow.fromName,
          replyTo: formEmailRow.replyTo,
          subject: formEmailRow.subject,
          bodyText: formEmailRow.bodyText,
          receivedAt: formEmailRow.receivedAt,
        }
      : null;
    res.json({ conversation, contact, messages: messageRows, booking: bookingRows[0] ?? null, formEmail });
  });

  router.get("/tenant/:id/connections", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    await ensureForwardingConnection(repo, tenant, deps.env.INBOUND_EMAIL_DOMAIN);
    const [emailRows, calendarRows] = await Promise.all([repo.listEmailConnections(), repo.listCalendarConnections()]);
    const forwarding = emailRows.find((row) => row.provider === "forwarding");
    res.json({
      email: emailRows.map((row) => ({
        id: row.id,
        provider: row.provider,
        status: row.status,
        accountEmail: row.accountEmail,
        inboundAddress: row.inboundAddress,
        scopes: row.scopes,
        lastSyncAt: row.lastSyncAt,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      calendar: calendarRows.map((row) => ({
        id: row.id,
        provider: row.provider,
        status: row.status,
        accountEmail: row.accountEmail,
        scopes: row.scopes,
        settings: row.settings,
        lastSyncAt: row.lastSyncAt,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      forwardingAddress: forwarding?.inboundAddress ?? null,
    });
  });

  router.post("/tenant/:id/connections/:kind/:provider/disconnect", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const kind = req.params.kind;
    const provider = req.params.provider ?? "";
    if (kind === "email") {
      const connection = (await repo.listEmailConnections()).find((row) => row.provider === provider);
      if (!connection) {
        res.status(404).json({ error: "connection not found" });
        return;
      }
      const updated = await repo.updateEmailConnection(connection.id, {
        status: "disconnected",
        encryptedCredentials: null,
        lastError: null,
      });
      res.json(updated);
      return;
    }
    if (kind === "calendar") {
      const connection = (await repo.listCalendarConnections()).find((row) => row.provider === provider);
      if (!connection) {
        res.status(404).json({ error: "connection not found" });
        return;
      }
      const updated = await repo.updateCalendarConnection(connection.id, {
        status: "disconnected",
        encryptedCredentials: null,
        lastError: null,
      });
      res.json(updated);
      return;
    }
    res.status(400).json({ error: "kind must be email or calendar" });
  });

  router.get("/tenant/:id/instant-reply/summary", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : new Date();
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      res.status(400).json({ error: "from and to must be dates" });
      return;
    }
    const counts = await countInstantReply(deps.db, tenant.id, from, to);
    res.json({ from, to, counts, line: renderInstantReplySummaryLine(counts) });
  });

  router.post("/tenant/:id/connect-link", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    const link = createConnectLink(deps.env, tenant);
    res.json(link);
  });

  router.post("/tenant/:id/connect-link/send", async (req, res) => {
    const repo = tenantRepo(deps.db, req.params.id ?? "");
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).json({ error: "tenant not found" });
      return;
    }
    if (tenant.ownerMobiles.length === 0) {
      res.status(400).json({ error: "tenant has no owner mobiles" });
      return;
    }
    const link = createConnectLink(deps.env, tenant);
    for (const mobile of tenant.ownerMobiles) {
      await enqueueSend(deps, {
        tenantId: tenant.id,
        to: mobile,
        body: `Connect your email so we can answer web leads in seconds: ${link.url}`,
        kind: "owner",
        recordMessage: false,
        sender: "system",
        idempotencyKey: `connect-link:${tenant.id}:${link.expiresAt.getTime()}:${mobile}`,
      });
    }
    res.json({ sent: true, url: link.url, expiresAt: link.expiresAt });
  });

  router.get("/events", async (req, res) => {
    const level = String(req.query.level ?? "error");
    const allowed = ["info", "warn", "error"].includes(level) ? level : "error";
    const eventRows = await deps.db
      .select()
      .from(eventLogs)
      .where(eq(eventLogs.level, allowed as "info" | "warn" | "error"))
      .orderBy(desc(eventLogs.createdAt))
      .limit(200);
    const jobRows = await deps.db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ["failed", "dead"]))
      .orderBy(desc(jobs.updatedAt))
      .limit(100);
    res.json({ events: eventRows, jobs: jobRows });
  });

  router.get("/agents", (_req, res) => {
    res.json(
      listAgents().map((agent) => ({
        ...agent.manifest,
        currentPromptVersion: agent.currentPromptVersion,
        promptVersions: Object.keys(agent.prompts),
      })),
    );
  });

  router.post("/simulate", async (req, res) => {
    if (!deps.env.ENABLE_SIMULATOR) {
      res.status(404).json({ error: "simulator disabled" });
      return;
    }
    try {
      const result = await runSimulation(deps, {
        tenantSlug: typeof req.body?.tenantSlug === "string" ? req.body.tenantSlug : "south-boston-electric",
        kind: req.body?.kind === "sms" ? "sms" : "missed_call",
        phone: typeof req.body?.phone === "string" ? req.body.phone : "+16175550123",
        body: typeof req.body?.body === "string" ? req.body.body : undefined,
        owner: Boolean(req.body?.owner),
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  router.post("/simulate/inbound-email", async (req, res) => {
    if (!deps.env.ENABLE_SIMULATOR) {
      res.status(404).json({ error: "simulator disabled" });
      return;
    }
    const rawSample = typeof req.body?.sample === "string" ? req.body.sample : "hot";
    const sample = INBOUND_EMAIL_SAMPLES.includes(rawSample as InboundEmailSample)
      ? (rawSample as InboundEmailSample)
      : null;
    if (!sample) {
      res.status(400).json({ error: `sample must be one of ${INBOUND_EMAIL_SAMPLES.join(", ")}` });
      return;
    }
    const customBody = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (sample === "custom" && !customBody) {
      res.status(400).json({ error: "custom sample requires a body" });
      return;
    }
    try {
      const result = await runInboundEmailSimulation(deps, {
        tenantSlug: typeof req.body?.tenantSlug === "string" ? req.body.tenantSlug : "south-boston-electric",
        sample,
        ...(typeof req.body?.from === "string" ? { from: req.body.from } : {}),
        ...(typeof req.body?.fromName === "string" ? { fromName: req.body.fromName } : {}),
        ...(typeof req.body?.subject === "string" ? { subject: req.body.subject } : {}),
        ...(sample === "custom" ? { body: customBody } : {}),
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  router.get("/tenant/:id/agents/:agentId", (req, res) => {
    const manifest = manifestView(req.params.agentId ?? "");
    if (!manifest) {
      res.status(404).json({ error: "agent not found" });
      return;
    }
    res.json(manifest);
  });

  return router;
}
