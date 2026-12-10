import {
  fallbackExtractLeadFields,
  mergeLeadFields,
  type AgentContext,
  type AgentResult,
} from "@tj/core";
import { settingsSchema, type BookingSettings } from "./manifest.js";

const CONFIRMATIONS = /^(yes|yep|yeah|sure|that works|works for me|confirm|book it|sounds good)[.! ]*$/i;

export async function handle(ctx: AgentContext): Promise<AgentResult> {
  const settings: BookingSettings = settingsSchema.parse(ctx.settings);
  const existing = ctx.conversation.fields;
  const current = fallbackExtractLeadFields([ctx.inbound.body]);
  const chosenTime = current.preferredTime ?? (CONFIRMATIONS.test(ctx.inbound.body.trim()) ? existing.preferredTime : undefined);
  const link = ctx.config.booking.url;
  let fields = mergeLeadFields(existing, current.preferredTime ? { preferredTime: current.preferredTime } : {});

  if (!chosenTime) {
    return {
      fields,
      reply: `${ctx.config.businessName}: You can pick a time here: ${link}. If you prefer, reply with a day and time that works.`,
      nextAgent: "booking",
      status: "active",
    };
  }

  fields = mergeLeadFields(fields, { preferredTime: chosenTime });
  const confirmation =
    settings.confirmationText ??
    `You are booked for ${chosenTime}. The owner will confirm shortly. Reply STOP to opt out.`;

  return {
    fields,
    reply: confirmation,
    nextAgent: null,
    status: "booked",
    ownerAlert: "booking",
    booking: {
      slotStart: null,
      slotText: chosenTime,
      link,
    },
  };
}
