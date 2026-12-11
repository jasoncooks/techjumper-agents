import { z } from "zod";
import {
  DEFAULT_PIPELINE,
  claimsEscalation,
  detectKeywords,
  emergencyKeywords,
  getNicheTemplate,
  isHelpKeyword,
  isOptInKeyword,
  isOptOutKeyword,
  mergeLeadFields,
  normalizeKeyword,
  validateOutbound,
  type AgentContext,
  type AgentResult,
  type LeadFields,
  type TenantConfig,
} from "@tj/core";
import { tenantRepo, type ContactRow, type ConversationRow, type MessageRow, type TenantRow } from "@tj/db";
import { getAgent } from "@tj/registry";
import type { JobRow } from "@tj/queue";
import { loadConfig, mergeSettings, tenantIdentity, conversationView, contactView, isOwnerNumber } from "./common.js";
import { handleOwnerCommand } from "./owner-commands.js";
import { handleInstantReplySms } from "../instant-reply/booking.js";
import { enqueueSend, sendOwnerAlert } from "./send.js";
import type { ServerDeps } from "./types.js";

const inboundPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  conversationId: z.string().uuid(),
  messageId: z.string().uuid().optional(),
  from: z.string().min(1),
  body: z.string(),
  kind: z.string().optional(),
});

const ownerSmsPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  messageId: z.string().uuid().optional(),
  from: z.string().min(1),
  body: z.string(),
  kind: z.string().optional(),
});

const missedCallPayloadSchema = z.object({
  tenantId: z.string().uuid(),
  conversationId: z.string().uuid(),
  contactId: z.string().uuid().optional(),
  phone: z.string().min(1),
  callSid: z.string().nullable().optional(),
  kind: z.string().optional(),
});

const LEAD_FALLBACK = "Thanks, the owner will text you back shortly.";

function truncate(value: string, max = 300): string {
  return value.length <= max ? value : `${value.slice(0, max - 3)}...`;
}

function threadSummary(messages: MessageRow[]): string {
  return messages
    .slice(-6)
    .map((message) => {
      const sender = message.direction === "inbound" ? "Lead" : message.sender === "owner" ? "Owner" : "Assistant";
      return `${sender}: ${message.body}`;
    })
    .join(" | ");
}

async function enabledAgentId(
  repo: ReturnType<typeof tenantRepo>,
  config: TenantConfig,
  currentAgent: string | null,
): Promise<string | null> {
  const rows = await repo.listAgents();
  const byId = new Map(rows.map((row) => [row.agentId, row]));
  const template = getNicheTemplate(config.niche);
  const pipeline = [...DEFAULT_PIPELINE] as string[];
  const start = currentAgent && pipeline.includes(currentAgent) ? pipeline.indexOf(currentAgent) : 0;
  for (let index = start; index < pipeline.length; index += 1) {
    const agentId = pipeline[index];
    if (!agentId) continue;
    const row = byId.get(agentId);
    const enabled = row ? row.enabled : template.defaultAgents[agentId] ?? false;
    if (enabled && getAgent(agentId)) return agentId;
  }
  return null;
}

async function safeRunAgent(
  deps: ServerDeps,
  agentId: string,
  ctx: AgentContext,
  config: TenantConfig,
): Promise<AgentResult> {
  const agent = getAgent(agentId);
  if (!agent) {
    return { reply: null, status: "handoff", nextAgent: null, ownerAlert: "lead" };
  }

  const runOnce = async (): Promise<AgentResult> => agent.handle(ctx);
  let result: AgentResult;
  try {
    result = await runOnce();
  } catch (error) {
    ctx.log("warn", "agent_inference_failed", `agent ${agentId} failed: ${error instanceof Error ? error.message : String(error)}`, { agentId });
    try {
      result = await runOnce();
    } catch (second) {
      ctx.log("warn", "agent_inference_failed", `agent ${agentId} failed after retry: ${second instanceof Error ? second.message : String(second)}`, {
        agentId,
      });
      return {
        reply: LEAD_FALLBACK,
        status: "handoff",
        nextAgent: null,
        ownerAlert: "lead",
      };
    }
  }

  const isEscalationAllowed = (candidate: AgentResult): boolean =>
    candidate.status === "handoff" || Boolean(candidate.ownerAlert);

  if (result.reply) {
    const check = validateOutbound(result.reply, { bookingUrl: config.booking.url });
    const escalationClaim = claimsEscalation(result.reply);
    if (check.ok && (!escalationClaim || isEscalationAllowed(result))) return result;
    ctx.log(
      "warn",
      "guardrail_rejected",
      `agent ${agentId} reply failed guardrails: ${check.ok ? "claimed escalation not performed" : check.reason ?? "unknown"}`,
      { agentId, reply: result.reply },
    );
    try {
      const retry = await runOnce();
      if (retry.reply) {
        const retryCheck = validateOutbound(retry.reply, { bookingUrl: config.booking.url });
        const retryEscalationClaim = claimsEscalation(retry.reply);
        if (retryCheck.ok && (!retryEscalationClaim || isEscalationAllowed(retry))) return retry;
      }
      ctx.log(
        "warn",
        "guardrail_failed_after_retry",
        `agent ${agentId} reply still failed guardrails after retry; handing off to owner`,
        { agentId },
      );
    } catch (error) {
      ctx.log(
        "warn",
        "guardrail_retry_failed",
        `agent ${agentId} retry failed: ${error instanceof Error ? error.message : String(error)}; handing off to owner`,
        { agentId },
      );
    }
    return {
      reply: LEAD_FALLBACK,
      status: "handoff",
      nextAgent: null,
      fields: result.fields,
      ownerAlert: "lead",
    };
  }

  return result;
}

async function handleEmergency(
  deps: ServerDeps,
  tenant: TenantRow,
  config: TenantConfig,
  repo: ReturnType<typeof tenantRepo>,
  conversation: ConversationRow,
  contact: ContactRow,
  body: string,
  at: Date,
): Promise<boolean> {
  const keyword = detectKeywords(body, emergencyKeywords(config));
  if (!keyword) return false;

  const fields = mergeLeadFields(conversation.fields as LeadFields, {
    urgency: "emergency",
    ownerAlerted: true,
    emergencyKeyword: keyword,
  });
  await repo.updateConversation(conversation.id, {
    fields,
    status: "handoff",
    currentAgent: null,
    lastMessageAt: at,
  });

  const template = getNicheTemplate(config.niche);
  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: contact.phone ?? "",
    body: template.emergencyMessage,
    conversationId: conversation.id,
    kind: "lead",
    leadInitiated: true,
    sender: "system",
    recordMessage: true,
  });

  const messages = await repo.getMessages(conversation.id, 50);
  const thread = threadSummary(messages);
  await sendOwnerAlert(
    deps,
    tenant,
    truncate(`[URGENT] Possible emergency (${keyword}) for ${contact.phone}. Thread: ${thread}`),
    { idempotencyKey: `emergency-alert:${conversation.id}:${messages.at(-1)?.id ?? Date.now()}` },
  );

  await repo.logEvent("warn", "emergency_handoff", `emergency keyword detected: ${keyword}`, {
    contactPhone: contact.phone,
    keyword,
  });
  return true;
}

async function runConversationAgent(
  deps: ServerDeps,
  tenant: TenantRow,
  config: TenantConfig,
  repo: ReturnType<typeof tenantRepo>,
  conversation: ConversationRow,
  contact: ContactRow,
  inbound: { kind: "missed_call" | "sms"; body: string; at: Date },
): Promise<void> {
  const agentId = await enabledAgentId(repo, config, conversation.currentAgent);
  if (!agentId) {
    await repo.logEvent("warn", "agent_disabled", "no enabled agent available for this conversation; inbound message was not answered", {
      reason: "agent_disabled",
    });
    return;
  }

  const agentRow = await repo.getAgent(agentId);
  const settings = mergeSettings(getAgent(agentId)?.manifest.defaultSettings, agentRow?.settings);
  const messages = (await repo.getMessages(conversation.id)).slice(-40).map((message) => ({
    id: message.id,
    conversationId: message.conversationId,
    direction: message.direction,
    sender: message.sender,
    body: message.body,
    createdAt: message.createdAt,
  }));

  const ctx: AgentContext = {
    tenant: tenantIdentity(tenant),
    config,
    settings,
    conversation: conversationView(conversation),
    contact: contactView(contact),
    messages,
    inbound,
    now: deps.now ? deps.now() : new Date(),
    infer: async (request) => {
      const response = await deps.router.chat({
        task: request.task,
        system: request.system,
        messages: request.messages,
        maxTokens: request.maxTokens,
        json: request.json,
        sessionId: request.sessionId ?? conversation.id,
        tenantId: tenant.id,
        conversationId: conversation.id,
      });
      return {
        text: response.text,
        provider: response.provider,
        model: response.model,
        usage: response.usage,
      };
    },
    log: (level, type, message, data) => repo.logEvent(level, type, message, data),
  };

  let result = await safeRunAgent(deps, agentId, ctx, config);
  const currentFields = conversation.fields as LeadFields;
  const fields = result.fields ? mergeLeadFields(currentFields, result.fields) : currentFields;
  let status = result.status ?? conversation.status;
  let nextAgent = result.nextAgent === undefined ? conversation.currentAgent : result.nextAgent;
  if (result.handoff || status === "handoff") {
    status = "handoff";
    nextAgent = null;
  }
  if (result.booking) {
    status = result.status ?? "booked";
    nextAgent = result.nextAgent ?? null;
  }

  if (!result.reply) {
    if (status === "active") {
      await repo.logEvent(
        "warn",
        "agent_no_reply",
        `agent ${agentId} produced no reply for inbound ${inbound.kind}; handing off with fallback`,
        { agentId, reason: "agent_no_reply" },
      );
      status = "handoff";
      nextAgent = null;
      result = {
        ...result,
        reply: LEAD_FALLBACK,
        status: "handoff",
        ownerAlert: result.ownerAlert ?? "lead",
      };
    } else if (status === "handoff") {
      await repo.logEvent("warn", "handoff_without_reply", `agent ${agentId} handed off without a reply; sending fallback`, {
        agentId,
        reason: "handoff",
      });
      result = { ...result, reply: LEAD_FALLBACK };
    } else if (status === "booked") {
      await repo.logEvent("warn", "booking_without_reply", `agent ${agentId} booked without a reply; sending confirmation`, {
        agentId,
      });
      result = {
        ...result,
        reply: `You are booked for ${result.booking?.slotText ?? fields.preferredTime ?? "your visit"}. The owner will confirm shortly. Reply STOP to opt out.`,
      };
    }
  }

  await repo.updateConversation(conversation.id, {
    fields,
    status,
    currentAgent: nextAgent,
  });

  if (typeof fields.name === "string" && fields.name && fields.name !== contact.name) {
    await repo.updateContact(contact.id, { name: fields.name });
  }

  if (result.booking) {
    await repo.createBooking({
      conversationId: conversation.id,
      contactId: contact.id,
      slotStart: result.booking.slotStart ?? null,
      slotText: result.booking.slotText,
      bookingLink: result.booking.bookingLink ?? result.booking.link ?? config.booking.url,
      status: result.booking.status ?? "pending",
    });
  }

  if (config.handoff.notifyOwner) {
    if (result.ownerAlert === "lead") {
      const alert = truncate(
        `[Lead ${contact.phone}] ${fields.name ?? "No name"} needs ${fields.need ?? "service"}. ${fields.address ?? "Address pending"}.${fields.urgency ? ` Urgency: ${fields.urgency}.` : ""}`,
      );
      await sendOwnerAlert(deps, tenant, alert, { idempotencyKey: `lead-alert:${conversation.id}` });
    }
    if (result.booking) {
      const alert = truncate(
        `[Booking] ${result.booking.slotText} for ${fields.name ?? "lead"} (${contact.phone}). ${fields.address ?? "Address pending"}.`,
      );
      await sendOwnerAlert(deps, tenant, alert, { idempotencyKey: `booking-alert:${conversation.id}` });
    }
  }

  if (result.reply) {
    await enqueueSend(deps, {
      tenantId: tenant.id,
      to: contact.phone ?? "",
      body: result.reply,
      conversationId: conversation.id,
      kind: "lead",
      leadInitiated: true,
      sender: "agent",
      agentId,
      recordMessage: true,
    });
  }

  await repo.logEvent("info", "agent_handled", `agent ${agentId} handled ${inbound.kind}`, {
    status,
    nextAgent,
  });
}

async function handleOptOut(
  deps: ServerDeps,
  tenant: TenantRow,
  repo: ReturnType<typeof tenantRepo>,
  conversation: ConversationRow,
  contact: ContactRow,
  now: Date,
  body: string,
): Promise<void> {
  await repo.updateContact(contact.id, { optedOut: true, optedOutAt: now });
  await repo.addConsent("opt_out", contact.id, normalizeKeyword(body));
  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: contact.phone ?? "",
    body: `You're unsubscribed from ${tenant.businessName}. Reply START to resubscribe.`,
    conversationId: conversation.id,
    kind: "lead",
    leadInitiated: true,
    sender: "system",
    bypassSuppression: true,
    recordMessage: true,
  });
}

async function handleHelp(
  deps: ServerDeps,
  tenant: TenantRow,
  repo: ReturnType<typeof tenantRepo>,
  conversation: ConversationRow,
  contact: ContactRow,
  config: TenantConfig,
): Promise<void> {
  await repo.addConsent("help", contact.id, "HELP");
  const services = config.services.slice(0, 2).join(" and ");
  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: contact.phone ?? "",
    body: `${tenant.businessName}: This is an automated assistant. ${services ? `We help with ${services}. ` : ""}A human can jump in. Reply STOP to opt out.`,
    conversationId: conversation.id,
    kind: "lead",
    leadInitiated: true,
    sender: "system",
    recordMessage: true,
  });
}

async function handleInbound(
  deps: ServerDeps,
  tenant: TenantRow,
  config: TenantConfig,
  payload: z.infer<typeof inboundPayloadSchema>,
): Promise<void> {
  const repo = tenantRepo(deps.db, tenant.id);
  const body = payload.body ?? "";

  if (isOwnerNumber(tenant, payload.from)) {
    await handleOwnerCommand(deps, tenant, payload.from, body);
    return;
  }

  const conversation = await repo.getConversation(payload.conversationId);
  if (!conversation) {
    await repo.logEvent("error", "conversation_missing", "inbound job conversation was not found");
    return;
  }
  const contact = await repo.getContact(conversation.contactId);
  if (!contact) {
    await repo.logEvent("error", "contact_missing", "inbound job contact was not found");
    return;
  }
  const now = deps.now ? deps.now() : new Date();

  if (isOptOutKeyword(body)) {
    await handleOptOut(deps, tenant, repo, conversation, contact, now, body);
    return;
  }

  if (contact.optedOut) {
    if (isOptInKeyword(body)) {
      await repo.updateContact(contact.id, { optedOut: false, optedOutAt: null });
      await repo.addConsent("opt_in", contact.id, normalizeKeyword(body));
      await enqueueSend(deps, {
        tenantId: tenant.id,
        to: contact.phone ?? "",
        body: `You're resubscribed to ${tenant.businessName}. Reply STOP to opt out.`,
        conversationId: conversation.id,
        kind: "lead",
        leadInitiated: true,
        sender: "system",
        recordMessage: true,
      });
    } else {
      await repo.logEvent("warn", "inbound_suppressed", `suppressed inbound handling for opted-out contact ${contact.phone}`, {
        reason: "opted_out",
      });
    }
    return;
  }

  const keyword = normalizeKeyword(body);
  if (keyword === "START" || keyword === "UNSTOP") {
    await repo.addConsent("opt_in", contact.id, keyword);
    await enqueueSend(deps, {
      tenantId: tenant.id,
      to: contact.phone ?? "",
      body: `You're already subscribed to ${tenant.businessName}. Reply STOP to opt out.`,
      conversationId: conversation.id,
      kind: "lead",
      leadInitiated: true,
      sender: "system",
      recordMessage: true,
    });
    return;
  }

  if (isHelpKeyword(body)) {
    await handleHelp(deps, tenant, repo, conversation, contact, config);
    return;
  }

  if (await handleEmergency(deps, tenant, config, repo, conversation, contact, body, now)) return;

  if (conversation.ownerTakeover || conversation.status === "handoff") {
    const reason = conversation.ownerTakeover ? "owner_takeover" : "handoff";
    await repo.logEvent(
      "warn",
      "inbound_relayed_to_owner",
      `conversation is in ${reason}; relayed lead message to owner instead of running an agent`,
      { reason, messageId: payload.messageId },
    );
    await sendOwnerAlert(deps, tenant, truncate(`[Lead ${contact.phone}]: ${body}`), {
      idempotencyKey: `relay:${payload.messageId ?? conversation.id}`,
    });
    return;
  }

  if (conversation.currentAgent === "instant-reply") {
    await handleInstantReplySms(deps, tenant, repo, conversation, contact, body, now);
    return;
  }

  await runConversationAgent(deps, tenant, config, repo, conversation, contact, {
    kind: "sms",
    body,
    at: now,
  });
}

async function handleMissedCall(
  deps: ServerDeps,
  tenant: TenantRow,
  config: TenantConfig,
  payload: z.infer<typeof missedCallPayloadSchema>,
): Promise<void> {
  const repo = tenantRepo(deps.db, tenant.id);
  const conversation = await repo.getConversation(payload.conversationId);
  if (!conversation) {
    await repo.logEvent("error", "conversation_missing", "missed call job conversation was not found");
    return;
  }
  const contact = await repo.getContact(conversation.contactId);
  if (!contact) {
    await repo.logEvent("error", "contact_missing", "missed call job contact was not found");
    return;
  }
  if (contact.optedOut) {
    await repo.logEvent("warn", "missed_call_suppressed", `suppressed missed call for opted-out contact ${contact.phone}`, {
      reason: "opted_out",
    });
    return;
  }
  if (conversation.ownerTakeover || conversation.status === "handoff") {
    const reason = conversation.ownerTakeover ? "owner_takeover" : "handoff";
    await repo.logEvent(
      "warn",
      "missed_call_relayed_to_owner",
      `conversation is in ${reason}; relayed missed call to owner instead of running an agent`,
      { reason, callSid: payload.callSid },
    );
    await sendOwnerAlert(deps, tenant, truncate(`[Lead ${contact.phone}]: missed call`), {
      idempotencyKey: `missed-relay:${payload.callSid ?? conversation.id}`,
    });
    return;
  }
  await runConversationAgent(deps, tenant, config, repo, conversation, contact, {
    kind: "missed_call",
    body: "",
    at: deps.now ? deps.now() : new Date(),
  });
}

export async function processJob(deps: ServerDeps, job: JobRow): Promise<void> {
  if (!job.tenantId) {
    throw new Error(`job ${job.id} (${job.type}) has no tenant`);
  }
  if (job.type !== "missed_call" && job.type !== "inbound_sms" && job.type !== "owner_sms") return;
  const repo = tenantRepo(deps.db, job.tenantId);
  const tenant = await repo.getTenant();
  if (!tenant) throw new Error(`tenant ${job.tenantId} not found`);

  if (job.type === "owner_sms") {
    const payload = ownerSmsPayloadSchema.parse(job.payload);
    await handleOwnerCommand(deps, tenant, payload.from, payload.body ?? "");
    return;
  }

  const payload = job.type === "missed_call" ? missedCallPayloadSchema.parse(job.payload) : inboundPayloadSchema.parse(job.payload);
  if (tenant.status === "paused") {
    const ownerMessage =
      job.type === "inbound_sms" && isOwnerNumber(tenant, inboundPayloadSchema.parse(job.payload).from);
    if (!ownerMessage) {
      await repo.logEvent("info", "tenant_paused", "job skipped because tenant is paused", { jobType: job.type });
      return;
    }
  }
  const config = await loadConfig(repo, tenant);
  if (job.type === "missed_call") {
    await handleMissedCall(deps, tenant, config, missedCallPayloadSchema.parse(job.payload));
  } else {
    await handleInbound(deps, tenant, config, inboundPayloadSchema.parse(job.payload));
  }
}

export { truncate };
