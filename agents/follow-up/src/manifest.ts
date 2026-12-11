import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  delayHours: z.number().positive().optional(),
  maxTouches: z.number().int().positive().optional(),
});

export const manifest: AgentManifest = {
  id: "follow-up",
  name: "Follow-up",
  description: "Stub. Planned lead follow-up after an unanswered conversation.",
  version: "0.1.0",
  settingsSchema,
  defaultSettings: {},
  requiredTools: ["inference.reply"],
  channels: ["sms"],
  stub: true,
};
