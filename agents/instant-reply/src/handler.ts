import { mergeLeadFields, type AgentContext, type AgentResult } from "@tj/core";
import { settingsSchema } from "./manifest.js";
import { replyPattern } from "./prompts/v1.js";

export interface OfferedSlot {
  start: string;
  end: string;
  label: string;
}

export function parseSlotChoice(body: string, slotCount: number): number | null {
  const text = body.trim().toLowerCase();
  if (!text || slotCount <= 0) return null;
  const numeric = text.match(/(?:^|\s)(?:option\s*)?([1-9])(?:\s|$|\.|\))/) ?? text.match(/^([1-9])$/);
  if (numeric?.[1]) {
    const index = Number(numeric[1]) - 1;
    return index >= 0 && index < slotCount ? index : null;
  }
  if (/\b(first|1st)\b/.test(text)) return 0;
  if (/\b(second|2nd)\b/.test(text)) return slotCount > 1 ? 1 : null;
  if (/\b(third|3rd)\b/.test(text)) return slotCount > 2 ? 2 : null;
  return null;
}

export function matchOfferedSlot(body: string, slots: OfferedSlot[]): number | null {
  const choice = parseSlotChoice(body, slots.length);
  if (choice !== null) return choice;
  const lower = body.trim().toLowerCase();
  if (lower.length < 4) return null;
  const index = slots.findIndex((slot) => {
    const label = slot.label.toLowerCase();
    return lower.includes(label) || label.includes(lower);
  });
  return index >= 0 ? index : null;
}

export async function handle(ctx: AgentContext): Promise<AgentResult> {
  const settings = settingsSchema.parse(ctx.settings);
  const fields = ctx.conversation.fields;
  const rawSlots = Array.isArray(fields.instantReplySlots) ? (fields.instantReplySlots as OfferedSlot[]) : [];
  const slots = rawSlots.filter((slot) => slot && typeof slot.start === "string" && typeof slot.label === "string");
  const index = matchOfferedSlot(ctx.inbound.body, slots);

  if (index === null || !slots[index]) {
    const list = slots.map((slot, slotIndex) => `${slotIndex + 1}) ${slot.label}`).join(" ");
    return {
      fields: mergeLeadFields(fields, {}),
      reply: list
        ? `${ctx.config.businessName}: Reply ${slots.map((_slot, slotIndex) => slotIndex + 1).join(", ")} to pick a time: ${list}. Reply STOP to opt out.`
        : `${ctx.config.businessName}: What day and time works for you? Reply STOP to opt out.`,
      nextAgent: "instant-reply",
      status: "active",
    };
  }

  const chosen = slots[index];
  if (!chosen) return { reply: null, nextAgent: "instant-reply", status: "active" };
  const name = typeof fields.name === "string" && fields.name ? ` ${fields.name}` : "";
  const reply = `Thanks${name}, you are booked for ${chosen.label}. ${ctx.config.businessName} will see you then. Reply STOP to opt out.`;
  return {
    fields: mergeLeadFields(fields, { chosenSlot: chosen.label, chosenSlotStart: chosen.start }),
    reply: reply.length <= 320 ? reply : `${ctx.config.businessName}: You are booked for ${chosen.label}. Reply STOP to opt out.`,
    nextAgent: null,
    status: "booked",
    ownerAlert: "booking",
    booking: {
      slotStart: new Date(chosen.start),
      slotText: chosen.label,
      status: "confirmed",
    },
  };
}

export { replyPattern };
