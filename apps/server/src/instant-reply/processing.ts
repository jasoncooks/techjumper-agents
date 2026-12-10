import { eq } from "drizzle-orm";
import {
  getNicheTemplate,
  mergeLeadFields,
  type LeadFields,
  type TenantConfig,
} from "@tj/core";
import {
  formatSlotList,
  type CalendarSource,
  type InboundEmail,
  type Slot,
} from "@tj/connectors";
import {
  extractLead,
  settingsSchema,
  sortLead,
  type ExtractedLead,
  type InstantReplySettings,
  type OfferedSlot,
} from "@tj/agent-instant-reply";
import { inboundEmails, tenantRepo, type CalendarConnectionRow, type ContactRow, type ConversationRow, type EmailConnectionRow, type TenantRow } from "@tj/db";
import { ensureConnectors } from "../connectors/runtime.js";
import { loadConfig } from "../engine/common.js";
import { enqueueSend, sendOwnerAlert } from "../engine/send.js";
import type { ServerDeps } from "../engine/types.js";
import { ingestInboundEmail } from "./email-ingest.js";

function truncate(value: string, max: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, Math.max(0, max - 3)).trim()}...`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function settingsFor(row: { settings?: unknown } | null): InstantReplySettings {
  return settingsSchema.parse(row?.settings ?? {});
}

async function connectedCalendar(repo: ReturnType<typeof tenantRepo>): Promise<CalendarConnectionRow | null> {
  const rows = await repo.listCalendarConnections();
  return rows.find((row) => row.status === "connected") ?? null;
}

export async function loadCalendarSource(
  deps: ServerDeps,
  repo: ReturnType<typeof tenantRepo>,
): Promise<{ source: CalendarSource | null; connection: CalendarConnectionRow | null }> {
  const connection = await connectedCalendar(repo);
  if (!connection) return { source: null, connection: null };
  const source = await ensureConnectors(deps).calendarSource(connection);
  return { source, connection };
}

export async function getOfferedSlots(
  deps: ServerDeps,
  repo: ReturnType<typeof tenantRepo>,
  tenant: TenantRow,
  config: TenantConfig,
  settings: InstantReplySettings,
  now: Date,
): Promise<{ slots: Slot[]; offered: OfferedSlot[]; source: CalendarSource | null; bookingLink?: string }> {
  const { source } = await loadCalendarSource(deps, repo);
  if (!source) return { slots: [], offered: [], source: null };
  const bookingLink = source.bookingLink;
  try {
    const slots = await source.getOpenSlots({
      from: now,
      to: addDays(now, settings.lookaheadDays),
      slotMinutes: settings.slotMinutes,
      timezone: tenant.timezone,
      hours: config.hours,
      closedDates: config.closedDates,
      max: settings.maxSlotsOffered,
      now,
    });
    return {
      slots,
      offered: slots.map((slot) => ({
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
        label: formatSlotList([slot], tenant.timezone).replace(/^\d+\)\s*/, ""),
      })),
      source,
      ...(bookingLink ? { bookingLink } : {}),
    };
  } catch (error) {
    await repo.logEvent("warn", "instant_reply_calendar_error", "calendar availability check failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { slots: [], offered: [], source, ...(bookingLink ? { bookingLink } : {}) };
  }
}

function needSummary(lead: ExtractedLead): string {
  const first = lead.requestText.split(/\n/).find((line) => line.trim()) ?? lead.requestText;
  return truncate(first.trim().replace(/[.!?\s]+$/, ""), 90);
}

function firstName(lead: ExtractedLead): string {
  const first = lead.name?.trim().split(/\s+/)[0];
  return first ? ` ${first}` : "";
}

export function composeSmsReply(input: {
  tenant: TenantRow;
  config: TenantConfig;
  lead: ExtractedLead;
  bucket: "hot" | "qualified" | "unclear";
  slots: Slot[];
  offered: OfferedSlot[];
  calendarConnected: boolean;
  bookingLink?: string;
}): string {
  const business = input.tenant.businessName;
  const name = firstName(input.lead);
  if (input.bucket === "unclear") {
    return `${business}: Hi${name}, thanks for reaching out. What service do you need and what is the service address? Reply STOP to opt out.`;
  }
  const answer = input.bucket === "hot" ? "Sorry you are dealing with that. We want to get you taken care of quickly." : "We can help with that.";
  let times: string;
  if (input.offered.length > 0) {
    const numbers = input.offered.map((_slot, index) => index + 1).join(", ");
    times = `Open times: ${formatSlotList(input.slots, input.tenant.timezone)}. Reply ${numbers} to pick one, or suggest a time.`;
  } else if (input.calendarConnected) {
    times = "I do not see open times in the next few days. What day and time works for you?";
  } else if (input.bookingLink ?? input.config.booking.url) {
    times = `You can pick a time here: ${input.bookingLink ?? input.config.booking.url}.`;
  } else {
    times = "What day and time works for you?";
  }
  return `${business}: Hi${name}, thanks for reaching out. ${answer} ${times} Reply STOP to opt out.`;
}

export function composeEmailReply(input: {
  tenant: TenantRow;
  lead: ExtractedLead;
  bucket: "hot" | "qualified" | "unclear";
  slots: Slot[];
  offered: OfferedSlot[];
  calendarConnected: boolean;
  config: TenantConfig;
  bookingLink?: string;
}): string {
  const business = input.tenant.businessName;
  const name = firstName(input.lead).trim() || "there";
  if (input.bucket === "unclear") {
    return `Hi ${name},\n\nThanks for reaching out to ${business}. What service do you need and what is the service address?\n\nThanks,\n${business}`;
  }
  const need = needSummary(input.lead);
  let times: string;
  if (input.offered.length > 0) {
    times = `Open times:\n${input.slots.map((slot, index) => `${index + 1}) ${formatSlotList([slot], input.tenant.timezone).replace(/^\d+\)\s*/, "")}`).join("\n")}\n\nReply with the number that works, or suggest another time.`;
  } else if (input.calendarConnected) {
    times = "I do not see open times in the next few days. What day and time works for you?";
  } else if (input.bookingLink ?? input.config.booking.url) {
    times = `You can pick a time here: ${input.bookingLink ?? input.config.booking.url}`;
  } else {
    times = "What day and time works for you?";
  }
  return `Hi ${name},\n\nThanks for reaching out to ${business}. We got your request ("${need}") and we can help.\n\n${times}\n\nThanks,\n${business}`;
}

export function hotOwnerAlert(input: {
  lead: ExtractedLead;
  need: string;
  slotsOffered: number;
  identifier: string;
}): string {
  const who = input.lead.name ?? "New lead";
  const contact = input.identifier;
  return truncate(
    `[Hot form lead] ${who} (${contact}): ${input.need}. ${input.slotsOffered > 0 ? `I texted them ${input.slotsOffered} open time${input.slotsOffered === 1 ? "" : "s"} to pick from.` : "I texted them asking for a good time."} Reply 'take over ${contact}' to step in.`,
    320,
  );
}

export function securityOwnerAlert(lead: ExtractedLead, quoted: string): string {
  const identifier = lead.phone ?? lead.email ?? "unknown lead";
  return truncate(
    `[Security check] ${identifier} sent an inquiry that asked for ${quoted}. No reply was sent. Review it in the admin.`,
    320,
  );
}

export function forwardingNoPhoneAlert(lead: ExtractedLead, need: string): string {
  const identifier = lead.email ?? "unknown email";
  return truncate(
    `[Form lead] ${lead.name ?? "No name"} (${identifier}): ${need}. No phone number, forwarding cannot reply by email. Reply 'reply ${identifier} <message>' to answer.`,
    320,
  );
}

async function firstOutboundAfter(repo: ReturnType<typeof tenantRepo>, conversationId: string, at: Date): Promise<boolean> {
  const messages = await repo.getMessages(conversationId, 200);
  return messages.some((message) => message.direction === "outbound" && message.createdAt >= at);
}

async function alreadyAnswered(
  repo: ReturnType<typeof tenantRepo>,
  row: typeof inboundEmails.$inferSelect,
): Promise<boolean> {
  if (!row.threadId) return false;
  const previous = await repo.findInboundEmailByThread(row.threadId, row.id);
  if (!previous?.conversationId) return false;
  return firstOutboundAfter(repo, previous.conversationId, previous.receivedAt);
}

async function contactAndConversation(
  repo: ReturnType<typeof tenantRepo>,
  lead: ExtractedLead,
  channel: "sms" | "email",
): Promise<{ contact: ContactRow; conversation: ConversationRow }> {
  const contact = await repo.upsertContact({
    phone: lead.phone ?? null,
    email: lead.email ?? null,
    source: "form",
    name: lead.name ?? null,
  });
  const conversation = await repo.getOrCreateConversation(contact.id, {
    status: "active",
    currentAgent: "instant-reply",
    channel,
    source: "form",
  });
  return { contact, conversation };
}

function leadFields(lead: ExtractedLead, sort: { bucket: string; emergencyKeyword?: string }): Partial<LeadFields> {
  return {
    ...(lead.name ? { name: lead.name } : {}),
    ...(lead.requestText ? { need: truncate(lead.requestText, 400) } : {}),
    ...(lead.phone ? { phone: lead.phone } : {}),
    ...(lead.email ? { email: lead.email } : {}),
    bucket: sort.bucket,
    ...(sort.emergencyKeyword ? { urgency: "emergency", emergencyKeyword: sort.emergencyKeyword } : {}),
    ...(sort.bucket === "hot" ? { urgency: "hot" } : {}),
  };
}

async function recordReplyEvent(
  repo: ReturnType<typeof tenantRepo>,
  row: typeof inboundEmails.$inferSelect,
  at: Date,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await repo.logEvent("info", "instant_reply.replied", `replied to inbound email ${row.id}`, {
    inboundEmailId: row.id,
    receivedAt: row.receivedAt.toISOString(),
    repliedAt: at.toISOString(),
    replySeconds: Math.max(0, Math.round((at.getTime() - row.receivedAt.getTime()) / 1000)),
    ...extra,
  });
}

export interface ProcessResult {
  status: "processed" | "ignored" | "skipped";
  bucket?: string;
  reason?: string;
}

export async function processInboundEmail(deps: ServerDeps, inboundEmailId: string): Promise<ProcessResult> {
  const [row] = await deps.db.select().from(inboundEmails).where(eq(inboundEmails.id, inboundEmailId)).limit(1);
  if (!row) return { status: "skipped", reason: "inbound_email_missing" };
  const repo = tenantRepo(deps.db, row.tenantId);
  const tenant = await repo.getTenant();
  if (!tenant) return { status: "skipped", reason: "tenant_missing" };
  if (row.status !== "new") return { status: "skipped", reason: `status_${row.status}` };

  const agentRow = await repo.getAgent("instant-reply");
  const enabled = agentRow?.enabled ?? false;
  if (!enabled || tenant.status === "paused" || (tenant.status !== "live" && tenant.status !== "shadow")) {
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: "instant_reply_disabled" });
    await repo.logEvent("info", "instant_reply_disabled", "instant reply is not enabled for this tenant", {
      inboundEmailId: row.id,
    });
    return { status: "ignored", reason: "instant_reply_disabled" };
  }

  const connection = row.connectionId ? await repo.getEmailConnection(row.connectionId) : null;
  if (row.connectionId && !connection) {
    await repo.updateInboundEmail(row.id, { status: "error", reason: "connection_missing" });
    return { status: "ignored", reason: "connection_missing" };
  }
  const config = await loadConfig(repo, tenant);
  const settings = settingsFor(agentRow);
  const answered = await alreadyAnswered(repo, row);
  const now = deps.now ? deps.now() : new Date();

  const lead = await extractLead(
    {
      from: { email: row.fromEmail, ...(row.fromName ? { name: row.fromName } : {}) },
      ...(row.replyTo ? { replyTo: row.replyTo } : {}),
      subject: row.subject,
      text: row.bodyText,
    },
    {
      infer: async (request) => {
        const response = await deps.router.chat({
          task: request.task,
          system: request.system,
          messages: request.messages,
          maxTokens: request.maxTokens,
          json: request.json,
          sessionId: request.sessionId ?? row.id,
          tenantId: tenant.id,
          conversationId: row.conversationId ?? undefined,
        });
        return { text: response.text, provider: response.provider, model: response.model, usage: response.usage };
      },
      log: (level, type, message, data) => repo.logEvent(level, type, message, data),
    },
  );

  const sort = sortLead({
    fromEmail: row.fromEmail,
    ...(row.fromName ? { fromName: row.fromName } : {}),
    subject: row.subject,
    text: `${row.bodyText}\n${lead.requestText}`,
    config,
    settings,
    businessEmails: connection?.accountEmail ? [connection.accountEmail] : [],
    alreadyAnswered: answered,
  });
  const sortData = { ...sort, extracted: lead, email: lead.email ?? row.fromEmail, phone: lead.phone ?? null };
  await repo.updateInboundEmail(row.id, {
    bucket: sort.bucket,
    securityFlag: Boolean(sort.security),
    extracted: sortData as unknown as Record<string, unknown>,
  });

  if (sort.reasons.includes("already_answered")) {
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: "already_answered" });
    await repo.logEvent("info", "instant_reply.already_answered", "a human already replied in this thread; skipped", {
      inboundEmailId: row.id,
    });
    return { status: "ignored", bucket: sort.bucket, reason: "already_answered" };
  }

  if (sort.security) {
    await sendOwnerAlert(deps, tenant, securityOwnerAlert(lead, sort.security.quoted), {
      idempotencyKey: `instant-reply-security:${row.id}`,
    });
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: "security" });
    await repo.logEvent("warn", "instant_reply.security", "inquiry asked for money, credentials, or addressed the assistant; no reply sent", {
      inboundEmailId: row.id,
      quoted: sort.security.quoted,
    });
    return { status: "ignored", bucket: sort.bucket, reason: "security" };
  }

  if (sort.bucket === "junk") {
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: sort.reasons.join(",") || "junk" });
    await repo.logEvent("info", "instant_reply.junk", `junk inquiry ignored: ${sort.reasons.join(", ")}`, {
      inboundEmailId: row.id,
      reasons: sort.reasons,
    });
    return { status: "ignored", bucket: sort.bucket, reason: "junk" };
  }

  const channel: "sms" | "email" = lead.phone ? "sms" : "email";
  const { contact, conversation } = await contactAndConversation(repo, lead, channel);
  const isNewContact = Math.abs(Date.now() - contact.firstContactAt.getTime()) < 3000;
  if (isNewContact) await repo.addConsent("first_contact", contact.id, "form");

  const inboundBody = truncate(`[Form] ${row.subject}\n${lead.requestText || row.bodyText}`, 4000);
  const existingMessages = await repo.getMessages(conversation.id, 500);
  if (!existingMessages.some((message) => message.direction === "inbound" && message.body === inboundBody)) {
    await repo.addMessage({
      conversationId: conversation.id,
      direction: "inbound",
      sender: "lead",
      body: inboundBody,
      status: "received",
      createdAt: row.receivedAt,
    });
  }
  await repo.updateInboundEmail(row.id, { conversationId: conversation.id });

  let fields = mergeLeadFields(conversation.fields, leadFields(lead, sort));

  if (contact.optedOut) {
    await repo.updateConversation(conversation.id, { fields, currentAgent: "instant-reply" });
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: "opted_out" });
    await repo.logEvent("warn", "instant_reply_opted_out", `suppressed instant reply for opted-out contact ${contact.phone ?? contact.email ?? contact.id}`, {
      inboundEmailId: row.id,
    });
    return { status: "ignored", bucket: sort.bucket, reason: "opted_out" };
  }

  if (sort.emergencyKeyword) {
    const template = getNicheTemplate(config.niche);
    const emergencyReply = `${template.emergencyMessage} Reply STOP to opt out.`;
    await repo.updateConversation(conversation.id, {
      fields: mergeLeadFields(fields, { ownerAlerted: true }),
      status: "handoff",
      currentAgent: null,
      lastMessageAt: now,
    });
    if (lead.phone) {
      await enqueueSend(deps, {
        tenantId: tenant.id,
        to: lead.phone,
        body: emergencyReply,
        conversationId: conversation.id,
        kind: "lead",
        leadInitiated: true,
        sender: "system",
        recordMessage: true,
      });
    }
    await sendOwnerAlert(
      deps,
      tenant,
      truncate(`[URGENT] Possible emergency (${sort.emergencyKeyword}) from ${lead.phone ?? lead.email ?? "a form lead"}: ${needSummary(lead)}`, 320),
      { idempotencyKey: `instant-reply-emergency:${row.id}` },
    );
    await repo.updateInboundEmail(row.id, { status: "processed", reason: "emergency_handoff" });
    await recordReplyEvent(repo, row, now, { bucket: "hot", emergency: true });
    return { status: "processed", bucket: "hot", reason: "emergency" };
  }

  if (sort.bucket === "unclear" && fields.clarifyAsked === true) {
    await repo.updateConversation(conversation.id, { fields, currentAgent: "instant-reply" });
    await repo.updateInboundEmail(row.id, { status: "ignored", reason: "clarify_already_asked" });
    await repo.logEvent("info", "instant_reply.clarify_once", "clarifying question already asked for this lead; skipped", {
      inboundEmailId: row.id,
    });
    return { status: "ignored", bucket: sort.bucket, reason: "clarify_already_asked" };
  }
  if (sort.bucket === "unclear") fields = mergeLeadFields(fields, { clarifyAsked: true });

  const { slots, offered, source, bookingLink } = sort.bucket === "unclear"
    ? { slots: [], offered: [], source: null, bookingLink: undefined }
    : await getOfferedSlots(deps, repo, tenant, config, settings, now);
  if (offered.length > 0) fields = mergeLeadFields(fields, { instantReplySlots: offered });
  fields = mergeLeadFields(fields, { replyWithinSeconds: settings.replyWithinSeconds });
  await repo.updateConversation(conversation.id, {
    fields,
    status: "active",
    currentAgent: "instant-reply",
    lastMessageAt: now,
  });

  if (sort.bucket === "hot") {
    const identifier = lead.phone ?? lead.email ?? row.fromEmail;
    await sendOwnerAlert(deps, tenant, hotOwnerAlert({ lead, need: needSummary(lead), slotsOffered: offered.length, identifier }), {
      idempotencyKey: `instant-reply-hot:${row.id}`,
    });
  }

  if (lead.phone) {
    const reply = composeSmsReply({
      tenant,
      config,
      lead,
      bucket: sort.bucket,
      slots,
      offered,
      calendarConnected: Boolean(source?.capabilities.availability),
      ...(bookingLink ? { bookingLink } : {}),
    });
    await enqueueSend(deps, {
      tenantId: tenant.id,
      to: lead.phone,
      body: reply,
      conversationId: conversation.id,
      kind: "lead",
      leadInitiated: true,
      sender: "agent",
      agentId: "instant-reply",
      recordMessage: true,
      idempotencyKey: `instant-reply-reply:${row.id}`,
    });
    await repo.updateInboundEmail(row.id, { status: "processed", reason: sort.bucket });
    await recordReplyEvent(repo, row, now, { bucket: sort.bucket });
    return { status: "processed", bucket: sort.bucket, reason: "sms_reply" };
  }

  const canEmail =
    Boolean(connection) &&
    connection?.provider !== "forwarding" &&
    settings.allowEmailReplies;
  if (!canEmail || !connection) {
    await repo.logEvent("warn", "instant_reply_no_phone_forwarding", "no phone number, forwarding cannot reply by email", {
      inboundEmailId: row.id,
      email: lead.email ?? row.fromEmail,
    });
    await sendOwnerAlert(deps, tenant, forwardingNoPhoneAlert(lead, needSummary(lead)), {
      idempotencyKey: `instant-reply-forwarding:${row.id}`,
    });
    await repo.updateInboundEmail(row.id, { status: "processed", reason: "forwarding_no_phone" });
    await recordReplyEvent(repo, row, now, { bucket: sort.bucket, channel: "owner_alert" });
    return { status: "processed", bucket: sort.bucket, reason: "forwarding_no_phone" };
  }

  const emailSource = await ensureConnectors(deps).emailSource(connection);
  if (!emailSource.capabilities.send || !emailSource.sendReply) {
    await repo.logEvent("warn", "instant_reply_no_phone_forwarding", "connection cannot send email; alerted owner instead", {
      inboundEmailId: row.id,
    });
    await sendOwnerAlert(deps, tenant, forwardingNoPhoneAlert(lead, needSummary(lead)), {
      idempotencyKey: `instant-reply-forwarding:${row.id}`,
    });
    await repo.updateInboundEmail(row.id, { status: "processed", reason: "email_send_unavailable" });
    return { status: "processed", bucket: sort.bucket, reason: "email_send_unavailable" };
  }

  const replyText = composeEmailReply({
    tenant,
    lead,
    bucket: sort.bucket,
    slots,
    offered,
    calendarConnected: Boolean(source?.capabilities.availability),
    config,
    ...(bookingLink ? { bookingLink } : {}),
  });
  const sent = await emailSource.sendReply({
    to: lead.email ?? row.fromEmail,
    subject: `Re: ${row.subject}`,
    text: replyText,
    ...(row.bodyText ? { inReplyTo: row.replyTo ?? undefined, threadId: row.threadId ?? undefined } : {}),
  });
  await repo.addMessage({
    conversationId: conversation.id,
    direction: "outbound",
    sender: "agent",
    body: replyText,
    status: "sent",
    agentId: "instant-reply",
    twilioSid: null,
    createdAt: now,
  });
  await repo.logEvent("info", "instant_reply_email_sent", "sent email reply to lead", {
    inboundEmailId: row.id,
    emailId: sent.id,
  });
  await repo.updateInboundEmail(row.id, { status: "processed", reason: "email_reply" });
  await recordReplyEvent(repo, row, now, { bucket: sort.bucket, channel: "email" });
  return { status: "processed", bucket: sort.bucket, reason: "email_reply" };
}

export async function ingestEmailForConnection(
  deps: ServerDeps,
  tenant: TenantRow,
  connection: EmailConnectionRow,
  email: InboundEmail,
) {
  return ingestInboundEmail(deps, tenant, connection, email);
}
