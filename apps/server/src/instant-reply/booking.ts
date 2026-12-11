import { formatSlotList } from "@tj/connectors";
import { matchOfferedSlot, settingsSchema, type OfferedSlot } from "@tj/agent-instant-reply";
import { mergeLeadFields, type LeadFields, type TenantConfig } from "@tj/core";
import { tenantRepo, type ContactRow, type ConversationRow, type TenantRow } from "@tj/db";
import { loadConfig } from "../engine/common.js";
import { enqueueSend, sendOwnerAlert } from "../engine/send.js";
import type { ServerDeps } from "../engine/types.js";
import { getOfferedSlots, loadCalendarSource } from "./processing.js";

function offeredSlotsFrom(fields: LeadFields): OfferedSlot[] {
  return Array.isArray(fields.instantReplySlots)
    ? (fields.instantReplySlots as OfferedSlot[]).filter(
        (slot) => slot && typeof slot.start === "string" && typeof slot.label === "string",
      )
    : [];
}

function confirmationText(business: string, label: string): string {
  const text = `${business}: You're booked for ${label}. We will see you then. Reply STOP to opt out.`;
  return text.length <= 320 ? text : `${business}: You're booked for ${label}. Reply STOP to opt out.`;
}

function freshTimesReply(business: string, slots: Array<{ start: Date; end: Date }>, timezone: string, prefix: string): string {
  if (slots.length === 0) return `${business}: ${prefix} What day and time works for you? Reply STOP to opt out.`;
  const list = formatSlotList(slots, timezone);
  const numbers = slots.map((_slot, index) => index + 1).join(", ");
  return `${business}: ${prefix} Open times: ${list}. Reply ${numbers} to pick one, or suggest a time. Reply STOP to opt out.`;
}

export async function handleInstantReplySms(
  deps: ServerDeps,
  tenant: TenantRow,
  repo: ReturnType<typeof tenantRepo>,
  conversation: ConversationRow,
  contact: ContactRow,
  body: string,
  now: Date,
): Promise<void> {
  const agentRow = await repo.getAgent("instant-reply");
  if (!agentRow?.enabled) {
    await repo.logEvent("info", "instant_reply_disabled", "instant reply is disabled; SMS reply was not handled", {
      conversationId: conversation.id,
    });
    return;
  }
  const config: TenantConfig = await loadConfig(repo, tenant);
  const settings = settingsSchema.parse(agentRow.settings ?? {});
  const fields = conversation.fields as LeadFields;
  const offered = offeredSlotsFrom(fields);
  let index = matchOfferedSlot(body, offered);
  let slots = await getOfferedSlots(deps, repo, tenant, config, settings, now);

  if (index === null && slots.offered.length > 0) {
    const retry = matchOfferedSlot(body, slots.offered);
    if (retry !== null) index = retry;
  }

  if (index === null) {
    await repo.updateConversation(conversation.id, {
      fields: mergeLeadFields(fields, slots.offered.length > 0 ? { instantReplySlots: slots.offered } : {}),
      currentAgent: "instant-reply",
    });
    await enqueueSend(deps, {
      tenantId: tenant.id,
      to: contact.phone ?? "",
      body: freshTimesReply(tenant.businessName, slots.slots, tenant.timezone, "Please pick a time."),
      conversationId: conversation.id,
      kind: "lead",
      leadInitiated: true,
      sender: "agent",
      agentId: "instant-reply",
      recordMessage: true,
      idempotencyKey: `instant-reply-reoffer:${conversation.id}:${now.toISOString()}`,
    });
    return;
  }

  const chosen = (offered[index] ?? slots.offered[index]) as OfferedSlot | undefined;
  if (!chosen) return;
  const start = new Date(chosen.start);
  const end = new Date(chosen.end);
  const { source } = await loadCalendarSource(deps, repo);

  if (source?.capabilities.availability) {
    try {
      const check = await source.getOpenSlots({
        from: new Date(Math.max(now.getTime(), start.getTime() - 60 * 60 * 1000)),
        to: new Date(start.getTime() + settings.slotMinutes * 60_000 * 2),
        slotMinutes: settings.slotMinutes,
        timezone: tenant.timezone,
        hours: config.hours,
        closedDates: config.closedDates,
        max: settings.maxSlotsOffered,
        now,
      });
      if (!check.some((slot) => slot.start.getTime() === start.getTime())) {
        const fresh = await getOfferedSlots(deps, repo, tenant, config, settings, now);
        await repo.updateConversation(conversation.id, {
          fields: mergeLeadFields(fields, fresh.offered.length > 0 ? { instantReplySlots: fresh.offered } : {}),
          currentAgent: "instant-reply",
        });
        await enqueueSend(deps, {
          tenantId: tenant.id,
          to: contact.phone ?? "",
          body: freshTimesReply(tenant.businessName, fresh.slots, tenant.timezone, "That time was just taken."),
          conversationId: conversation.id,
          kind: "lead",
          leadInitiated: true,
          sender: "agent",
          agentId: "instant-reply",
          recordMessage: true,
          idempotencyKey: `instant-reply-taken:${conversation.id}:${chosen.start}`,
        });
        await repo.logEvent("info", "instant_reply.slot_taken", "offered slot was taken; offered fresh times", {
          conversationId: conversation.id,
          slot: chosen.label,
        });
        return;
      }
    } catch (error) {
      await repo.logEvent("warn", "instant_reply_slot_check_failed", "slot availability recheck failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  let calendarEventId: string | null = null;
  let status: "pending" | "confirmed" = "pending";
  let bookingLink = source?.bookingLink ?? config.booking.url;
  if (source?.capabilities.createEvents && source.createEvent) {
    try {
      const event = await source.createEvent({
        start,
        end,
        summary: `Service visit - ${String(fields.name ?? "New lead")}`,
        description: String(fields.need ?? "Service request from Instant Reply"),
        ...(contact.email ? { attendeeEmail: contact.email } : {}),
        timezone: tenant.timezone,
      });
      calendarEventId = event.eventId;
      status = "confirmed";
      bookingLink = event.htmlLink ?? bookingLink;
    } catch (error) {
      await repo.logEvent("error", "instant_reply_calendar_create_failed", "calendar event creation failed", {
        conversationId: conversation.id,
        error: error instanceof Error ? error.message : String(error),
      });
      await sendOwnerAlert(deps, tenant, `Could not create the calendar event for ${chosen.label}. Check the calendar connection.`, {
        idempotencyKey: `instant-reply-calendar-error:${conversation.id}:${chosen.start}`,
      });
      return;
    }
  }

  await repo.createBooking({
    conversationId: conversation.id,
    contactId: contact.id,
    slotStart: start,
    slotText: chosen.label,
    bookingLink,
    calendarEventId,
    status,
  });
  await repo.updateConversation(conversation.id, {
    fields: mergeLeadFields(fields, { preferredTime: chosen.label, chosenSlot: chosen.label, chosenSlotStart: chosen.start }),
    status: "booked",
    currentAgent: null,
    lastMessageAt: now,
  });

  await enqueueSend(deps, {
    tenantId: tenant.id,
    to: contact.phone ?? "",
    body: confirmationText(tenant.businessName, chosen.label),
    conversationId: conversation.id,
    kind: "lead",
    leadInitiated: true,
    sender: "agent",
    agentId: "instant-reply",
    recordMessage: true,
    idempotencyKey: `instant-reply-confirm:${conversation.id}:${chosen.start}`,
  });

  await sendOwnerAlert(
    deps,
    tenant,
    `[Booking] ${chosen.label} for ${String(fields.name ?? "lead")} (${contact.phone ?? contact.email ?? "no contact"}). ${String(fields.address ?? "Address pending")}.`,
    { idempotencyKey: `instant-reply-booking:${conversation.id}:${chosen.start}` },
  );
  await repo.logEvent("info", "instant_reply.booked", `lead booked ${chosen.label}`, {
    conversationId: conversation.id,
    slotStart: start.toISOString(),
    calendarEventId,
    status,
  });
}
