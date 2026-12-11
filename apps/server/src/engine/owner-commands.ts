import {
  formatHumanDate,
  formatTimeLabel,
  ownerPatchSchema,
  parseDeterministicOwnerChange,
  tenantConfigSchema,
  type OwnerChangeProposal,
  type OwnerPatch,
  type TenantConfig,
} from "@tj/core";
import { tenantRepo, type ContactRow, type ConversationRow, type TenantRow } from "@tj/db";
import { enqueueSend } from "./send.js";
import { ensureConnectors } from "../connectors/runtime.js";
import { loadConfig, normalizePhone } from "./common.js";
import type { ServerDeps } from "./types.js";

const HELP_TEXT =
  "Owner commands: TAKE OVER, RESUME, REPLY <phone|last> <message>, CLOSED <day or date>, OPEN <day> <hours>, HOURS <days> <hours>, ADD SERVICE <name>, PAUSE, UNPAUSE, UNDO. Reply YES or NO to confirm a pending change.";

const modelOwnerPatchSchema = ownerPatchSchema.strict();

function summarizePatch(patch: OwnerPatch): string {
  if (patch.tenantStatus === "paused") return "pause the assistant";
  if (patch.tenantStatus === "live") return "unpause the assistant";
  if (patch.addServices && patch.addServices.length > 0) {
    return `add service ${patch.addServices.join(", ")}`;
  }
  if (patch.closedDates && patch.closedDates.length > 0) {
    return `closed ${patch.closedDates.map((date) => formatHumanDate(date)).join(", ")}`;
  }
  if (patch.hours) {
    const parts = Object.entries(patch.hours).map(([day, value]) => {
      if (!value) return day;
      if ("closed" in value) return `${day} closed`;
      return `${day} ${formatTimeLabel(value.open)}-${formatTimeLabel(value.close)}`;
    });
    return `hours ${parts.join(", ")}`;
  }
  return "update settings";
}

function hasEffectiveChange(
  config: TenantConfig,
  tenantStatus: TenantRow["status"],
  patch: OwnerPatch,
): boolean {
  if (patch.tenantStatus) {
    const currentStatus = tenantStatus === "paused" ? "paused" : "live";
    if (patch.tenantStatus !== currentStatus) return true;
  }
  if (patch.addServices?.some((service) => !config.services.some((existing) => existing.toLowerCase() === service.toLowerCase()))) {
    return true;
  }
  if (patch.closedDates?.some((date) => !config.closedDates.includes(date))) return true;
  if (patch.hours) {
    for (const [day, value] of Object.entries(patch.hours)) {
      const current = config.hours[day as keyof typeof config.hours];
      if (!current || !value) return true;
      if ("closed" in current || "closed" in value) {
        if (!("closed" in current) || !("closed" in value)) return true;
      } else if (current.open !== value.open || current.close !== value.close) {
        return true;
      }
    }
  }
  return false;
}

async function proposeChange(
  deps: ServerDeps,
  tenant: TenantRow,
  config: TenantConfig,
  body: string,
  now: Date,
): Promise<OwnerChangeProposal | null> {
  try {
    const response = await deps.router.chat({
      task: "extract",
      system: `Translate the business owner's SMS command into a JSON settings patch.
Return only JSON with optional keys: hours (object of weekday to {open,close} in HH:MM 24 hour time, or {closed:true}), closedDates (array of YYYY-MM-DD), addServices (array of strings), tenantStatus ("paused" or "live").
Today is ${now.toISOString().slice(0, 10)}. Timezone is ${config.timezone}.
Do not include anything that is not part of the patch.`,
      messages: [{ role: "user", content: body }],
      json: true,
      maxTokens: 250,
      tenantId: tenant.id,
    });
    const parsed = modelOwnerPatchSchema.safeParse(JSON.parse(response.text));
    if (parsed.success && hasEffectiveChange(config, tenant.status, parsed.data)) {
      return { patch: parsed.data, summary: summarizePatch(parsed.data), command: "inferred" };
    }
  } catch {
    // Fall through to the deterministic parser.
  }

  const deterministic = parseDeterministicOwnerChange(body, { config, now });
  if (deterministic) return deterministic;
  return null;
}

function applyPatch(config: TenantConfig, patch: OwnerPatch): TenantConfig {
  const next = {
    ...config,
    hours: { ...config.hours, ...(patch.hours ?? {}) },
    closedDates: [...new Set([...config.closedDates, ...(patch.closedDates ?? [])])],
    services: [...new Set([...config.services, ...(patch.addServices ?? [])])],
  };
  return tenantConfigSchema.parse(next);
}

async function replyToOwner(deps: ServerDeps, tenant: TenantRow, ownerPhone: string, body: string): Promise<void> {
  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: ownerPhone,
    body,
    kind: "owner",
    recordMessage: false,
    sender: "system",
  });
}

function latestTakeoverConversation(conversations: ConversationRow[]): ConversationRow | null {
  return conversations.find((conversation) => conversation.ownerTakeover) ?? null;
}

async function sendOwnerEmailReply(
  deps: ServerDeps,
  tenant: TenantRow,
  contact: ContactRow,
  conversation: ConversationRow | null,
  message: string,
): Promise<boolean> {
  const repo = tenantRepo(deps.db, tenant.id);
  const connections = await repo.listEmailConnections();
  const connection = connections.find((row) => row.status === "connected" && row.provider !== "forwarding");
  if (!connection || !contact.email) return false;
  const source = await ensureConnectors(deps).emailSource(connection);
  if (!source.capabilities.send || !source.sendReply) return false;
  const text = `${message}\n\n${tenant.businessName}`;
  try {
    await source.sendReply({
      to: contact.email,
      subject: `Message from ${tenant.businessName}`,
      text,
    });
  } catch (error) {
    await repo.logEvent("error", "owner_email_reply_failed", "owner email reply failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
  if (conversation) {
    await repo.addMessage({
      conversationId: conversation.id,
      direction: "outbound",
      sender: "owner",
      body: text,
      status: "sent",
    });
  }
  await repo.logEvent("info", "owner_email_reply_sent", `owner replied by email to ${contact.email}`, {
    conversationId: conversation?.id ?? null,
  });
  return true;
}

async function handleTakeOver(
  deps: ServerDeps,
  tenant: TenantRow,
  ownerPhone: string,
  body: string,
): Promise<boolean> {
  const lower = body.trim().toLowerCase();
  if (!["take over", "takeover", "stop bot"].includes(lower) && !lower.startsWith("take over ")) return false;

  const repo = tenantRepo(deps.db, tenant.id);
  const phoneMatch = body.match(/(\+?\d[\d\s().-]{8,}\d)/);
  let target: ConversationRow | null = null;

  const emailMatch = body.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (phoneMatch?.[1]) {
    const contact = await repo.findContactByPhone(normalizePhone(phoneMatch[1]));
    if (contact) {
      const active = await repo.listActiveConversations(25);
      target = active.find((conversation) => conversation.contactId === contact.id) ?? null;
    }
  } else if (emailMatch?.[0]) {
    const contact = await repo.findContactByEmail(emailMatch[0]);
    if (contact) {
      const active = await repo.listActiveConversations(25);
      target = active.find((conversation) => conversation.contactId === contact.id) ?? null;
    }
  } else {
    const active = await repo.listActiveConversations(2);
    if (active.length > 1) {
      await replyToOwner(deps, tenant, ownerPhone, "Multiple active conversations. Reply: take over <phone>.");
      return true;
    }
    target = active[0] ?? null;
  }

  if (!target) {
    await replyToOwner(deps, tenant, ownerPhone, "No active conversation found. Reply: take over <phone>.");
    return true;
  }

  await repo.updateConversation(target.id, { ownerTakeover: true });
  await replyToOwner(
    deps,
    tenant,
    ownerPhone,
    `Got it. You are handling the conversation now. Reply RESUME to hand it back to the assistant.`,
  );
  return true;
}

async function handleResume(deps: ServerDeps, tenant: TenantRow, ownerPhone: string, body: string): Promise<boolean> {
  const lower = body.trim().toLowerCase();
  if (!["resume", "bot on", "resume bot", "start bot"].includes(lower)) return false;

  const repo = tenantRepo(deps.db, tenant.id);
  const conversations = await repo.listConversations(50);
  const target = latestTakeoverConversation(conversations);
  if (!target) {
    await replyToOwner(deps, tenant, ownerPhone, "No owner takeover is active.");
    return true;
  }
  await repo.updateConversation(target.id, { ownerTakeover: false });
  await replyToOwner(deps, tenant, ownerPhone, "The assistant is back on for that conversation.");
  return true;
}

async function handleReply(deps: ServerDeps, tenant: TenantRow, ownerPhone: string, body: string): Promise<boolean> {
  const match = body.match(/^reply\s+(\S+)\s+([\s\S]+)$/i);
  if (!match) return false;
  const targetToken = match[1] ?? "";
  const message = (match[2] ?? "").trim();
  if (!message) return false;

  const repo = tenantRepo(deps.db, tenant.id);
  let contact: ContactRow | null = null;

  if (targetToken.toLowerCase() === "last") {
    const [conversation] = await repo.listActiveConversations(1);
    if (conversation) contact = await repo.getContact(conversation.contactId);
  } else if (targetToken.includes("@")) {
    contact = await repo.findContactByEmail(targetToken);
  } else {
    contact = await repo.findContactByPhone(normalizePhone(targetToken));
  }

  if (!contact) {
    await replyToOwner(deps, tenant, ownerPhone, "I could not find that lead.");
    return true;
  }

  const existing = await repo.getLatestConversationForContact(contact.id);
  const conversation =
    existing ??
    (await repo.getOrCreateConversation(contact.id, {
      status: "active",
      channel: contact.phone ? "sms" : "email",
      source: "form",
    }));

  if (targetToken.includes("@") || (!contact.phone && contact.email)) {
    const sent = await sendOwnerEmailReply(deps, tenant, contact, conversation, message);
    if (sent) {
      await replyToOwner(deps, tenant, ownerPhone, `Sent to ${contact.email}.`);
      return true;
    }
    if (!contact.phone) {
      await replyToOwner(deps, tenant, ownerPhone, "That lead has no phone number and the email connection cannot send.");
      return true;
    }
  }

  if (!contact.phone) {
    await replyToOwner(deps, tenant, ownerPhone, "That lead has no phone number.");
    return true;
  }

  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: contact.phone,
    body: message,
    conversationId: conversation.id,
    kind: "lead",
    leadInitiated: true,
    sender: "owner",
    recordMessage: true,
  });
  await replyToOwner(deps, tenant, ownerPhone, `Sent to ${contact.phone}.`);
  return true;
}

async function applyPendingChange(
  deps: ServerDeps,
  tenant: TenantRow,
  ownerPhone: string,
  now: Date,
): Promise<boolean> {
  const repo = tenantRepo(deps.db, tenant.id);
  const pending = await repo.getLatestPendingChange(ownerPhone);
  if (!pending) return false;
  const config = await repo.getConfig();
  if (!config) return false;
  const parsedPatch = ownerPatchSchema.safeParse(pending.proposed);
  if (!parsedPatch.success) {
    await repo.setPendingChangeStatus(pending.id, "rejected");
    await replyToOwner(deps, tenant, ownerPhone, "That change could not be applied. Nothing was updated.");
    return true;
  }

  const before = config.config;
  const beforeStatus = tenant.status;
  const after = applyPatch(before, parsedPatch.data);
  await repo.setConfig(after);
  let afterStatus = beforeStatus;
  if (parsedPatch.data.tenantStatus) {
    afterStatus = parsedPatch.data.tenantStatus;
    await repo.updateTenant({ status: parsedPatch.data.tenantStatus });
  }
  await repo.addAudit(
    "owner_sms",
    "config.update",
    { config: before, status: beforeStatus },
    { config: after, status: afterStatus },
  );
  await repo.setPendingChangeStatus(pending.id, "applied");
  await replyToOwner(deps, tenant, ownerPhone, "Done. I updated your settings.");
  return true;
}

async function handleUndo(deps: ServerDeps, tenant: TenantRow, ownerPhone: string): Promise<boolean> {
  const repo = tenantRepo(deps.db, tenant.id);
  const audit = await repo.getLatestAppliedOwnerChange();
  if (!audit || !audit.before) {
    await replyToOwner(deps, tenant, ownerPhone, "There is no recent owner change to undo.");
    return true;
  }
  const before = audit.before as { config?: unknown; status?: string };
  const parsed = tenantConfigSchema.safeParse(before.config);
  const current = await repo.getConfig();
  if (!parsed.success || !current) {
    await replyToOwner(deps, tenant, ownerPhone, "I could not undo that change.");
    return true;
  }
  await repo.setConfig(parsed.data);
  if (before.status === "paused" || before.status === "live") {
    await repo.updateTenant({ status: before.status });
  }
  await repo.addAudit(
    "owner_sms",
    "config.undo",
    { config: current.config, status: tenant.status },
    { config: parsed.data, status: before.status ?? tenant.status },
  );
  await replyToOwner(deps, tenant, ownerPhone, "Done. I reverted the last change.");
  return true;
}

export async function handleOwnerCommand(
  deps: ServerDeps,
  tenant: TenantRow,
  ownerPhone: string,
  body: string,
): Promise<void> {
  const repo = tenantRepo(deps.db, tenant.id);
  const text = body.trim();
  const normalized = text.toLowerCase();
  const now = deps.now ? deps.now() : new Date();
  const configRow = await repo.getConfig();
  const config = configRow ? tenantConfigSchema.parse(configRow.config) : await loadConfig(repo, tenant);

  if (await handleTakeOver(deps, tenant, ownerPhone, text)) return;
  if (await handleResume(deps, tenant, ownerPhone, text)) return;
  if (await handleReply(deps, tenant, ownerPhone, text)) return;

  if (normalized === "yes") {
    const applied = await applyPendingChange(deps, tenant, ownerPhone, now);
    if (applied) return;
    await replyToOwner(deps, tenant, ownerPhone, "There is no pending change to confirm.");
    return;
  }
  if (normalized === "no") {
    const pending = await repo.getLatestPendingChange(ownerPhone);
    if (pending) {
      await repo.setPendingChangeStatus(pending.id, "rejected");
      await replyToOwner(deps, tenant, ownerPhone, "Okay, I did not change anything.");
    } else {
      await replyToOwner(deps, tenant, ownerPhone, "There is no pending change to cancel.");
    }
    return;
  }
  if (normalized === "undo") {
    await handleUndo(deps, tenant, ownerPhone);
    return;
  }

  const proposal = await proposeChange(deps, tenant, config, text, now);
  if (proposal) {
    await repo.createPendingChange(ownerPhone, proposal.patch, proposal.summary);
    await replyToOwner(
      deps,
      tenant,
      ownerPhone,
      `Got it: ${proposal.summary}. Reply YES to confirm or NO to cancel.`,
    );
    return;
  }

  await replyToOwner(deps, tenant, ownerPhone, HELP_TEXT);
}
