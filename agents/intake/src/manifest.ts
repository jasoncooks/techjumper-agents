import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  openingText: z.string().min(1).optional(),
  acknowledgeText: z.string().min(1).optional(),
});

export type IntakeSettings = z.infer<typeof settingsSchema>;

export const manifest: AgentManifest = {
  id: "intake",
  name: "Intake",
  description: "First touch. Sends the missed-call opening text and acknowledges the first inbound text.",
  version: "1.0.0",
  settingsSchema,
  defaultSettings: {},
  requiredTools: ["inference.reply"],
  channels: ["sms", "voice", "form"],
};
