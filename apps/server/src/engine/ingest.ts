import { tenantRepo, type TenantRow } from "@tj/db";
import { enqueue } from "@tj/queue";
import { isOwnerNumber } from "./common.js";
import type { ServerDeps } from "./types.js";

export interface IngestSmsInput {
  tenant: TenantRow;
  from: string;
  body: string;
  sid?: string | null;
}

export async function ingestInboundSms(deps: ServerDeps, input: IngestSmsInput) {
  const repo = tenantRepo(deps.db, input.tenant.id);
  if (input.sid) {
    const existing = await repo.findMessageByTwilioSid(input.sid);
    if (existing) {
      return { duplicate: true as const, contact: null, conversation: null, message: existing, ownerMessage: null };
    }
    const existingOwner = await repo.findOwnerMessageByTwilioSid(input.sid);
    if (existingOwner) {
      return { duplicate: true as const, contact: null, conversation: null, message: null, ownerMessage: existingOwner };
    }
  }

  if (isOwnerNumber(input.tenant, input.from)) {
    const ownerMessage = await repo.addOwnerMessage({
      direction: "inbound",
      sender: "owner",
      body: input.body,
      twilioSid: input.sid ?? null,
      status: "received",
    });

    await enqueue(deps.db, {
      type: "owner_sms",
      tenantId: input.tenant.id,
      idempotencyKey: input.sid ? `owner-sms:${input.sid}` : null,
      payload: {
        tenantId: input.tenant.id,
        messageId: ownerMessage.id,
        from: input.from,
        body: input.body,
        kind: "owner_sms",
      },
    });

    return {
      duplicate: false as const,
      contact: null,
      conversation: null,
      message: null,
      ownerMessage,
    };
  }

  const contact = await repo.upsertContact({ phone: input.from, source: "sms" });
  const isNew = Math.abs(Date.now() - contact.firstContactAt.getTime()) < 3000;
  if (isNew) await repo.addConsent("first_contact", contact.id);

  const conversation = await repo.getOrCreateConversation(contact.id, { status: "active", currentAgent: "intake" });

  const message = await repo.addMessage({
    conversationId: conversation.id,
    direction: "inbound",
    sender: "lead",
    body: input.body,
    twilioSid: input.sid ?? null,
    status: "received",
  });

  await enqueue(deps.db, {
    type: "inbound_sms",
    tenantId: input.tenant.id,
    idempotencyKey: input.sid ? `sms:${input.sid}` : null,
    payload: {
      tenantId: input.tenant.id,
      conversationId: conversation.id,
      messageId: message.id,
      from: input.from,
      body: input.body,
      kind: "sms",
    },
  });

  return { duplicate: false as const, contact, conversation, message, ownerMessage: null };
}

export interface IngestMissedCallInput {
  tenant: TenantRow;
  phone: string;
  callSid?: string | null;
}

export async function ingestMissedCall(deps: ServerDeps, input: IngestMissedCallInput) {
  const repo = tenantRepo(deps.db, input.tenant.id);
  if (isOwnerNumber(input.tenant, input.phone)) {
    await repo.logEvent("info", "owner_missed_call_ignored", "missed call from an owner mobile was ignored", {
      phone: input.phone,
      callSid: input.callSid ?? null,
    });
    return { contact: null, conversation: null };
  }
  const contact = await repo.upsertContact({ phone: input.phone, source: "missed_call" });
  const isNew = Math.abs(Date.now() - contact.firstContactAt.getTime()) < 3000;
  if (isNew) await repo.addConsent("first_contact", contact.id);
  const conversation = await repo.getOrCreateConversation(contact.id, {
    status: "active",
    currentAgent: "intake",
  });

  await enqueue(deps.db, {
    type: "missed_call",
    tenantId: input.tenant.id,
    idempotencyKey: input.callSid ? `missed:${input.callSid}` : null,
    payload: {
      tenantId: input.tenant.id,
      conversationId: conversation.id,
      contactId: contact.id,
      phone: input.phone,
      callSid: input.callSid ?? null,
      kind: "missed_call",
    },
  });

  return { contact, conversation };
}
