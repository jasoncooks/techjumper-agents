import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  replyWithinSeconds: z.number().int().positive().default(60),
  maxSlotsOffered: z.number().int().positive().default(3),
  slotMinutes: z.number().int().positive().default(60),
  lookaheadDays: z.number().int().positive().default(5),
  hotKeywords: z.array(z.string()).default([]),
  junkKeywords: z.array(z.string()).default([]),
  allowEmailReplies: z.boolean().default(true),
});

export type InstantReplySettings = z.infer<typeof settingsSchema>;

export const defaultSettings: InstantReplySettings = settingsSchema.parse({});

export const manifest: AgentManifest = {
  id: "instant-reply",
  name: "Instant Reply",
  description:
    "Catches web-form notifications and inquiry emails, sorts each lead, texts them back in under a minute with real calendar times, pages the owner for hot leads, and books the visit.",
  version: "1.0.0",
  settingsSchema,
  defaultSettings,
  requiredTools: [
    "email.read",
    "email.send",
    "calendar.availability",
    "calendar.book",
    "inference.extract",
    "inference.reply",
  ],
  channels: ["email", "sms"],
};
