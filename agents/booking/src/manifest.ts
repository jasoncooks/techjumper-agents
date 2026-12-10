import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  confirmationText: z.string().min(1).optional(),
  askForTimeWhenLinkProvided: z.boolean().optional(),
});

export type BookingSettings = z.infer<typeof settingsSchema>;

export const manifest: AgentManifest = {
  id: "booking",
  name: "Booking",
  description: "Offers the booking link, records a pending booking, and confirms the slot.",
  version: "1.0.0",
  settingsSchema,
  defaultSettings: {},
  requiredTools: ["inference.reply", "booking.link"],
  channels: ["sms", "voice", "form"],
};
