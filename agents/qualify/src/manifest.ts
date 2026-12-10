import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  maxTurnsBeforeHandoff: z.number().int().positive().optional(),
  alwaysAskPreferredTime: z.boolean().optional(),
});

export type QualifySettings = z.infer<typeof settingsSchema>;

export const manifest: AgentManifest = {
  id: "qualify",
  name: "Qualify",
  description: "Extracts lead fields one question at a time and hands off emergencies or human requests.",
  version: "1.0.0",
  settingsSchema,
  defaultSettings: {},
  requiredTools: ["inference.extract", "inference.reply"],
  channels: ["sms", "voice", "form"],
};
