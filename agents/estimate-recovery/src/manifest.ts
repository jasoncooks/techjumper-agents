import { z } from "zod";
import type { AgentManifest } from "@tj/core";

export const settingsSchema = z.object({
  followUpDays: z.number().positive().optional(),
  discountPercent: z.number().min(0).max(50).optional(),
});

export const manifest: AgentManifest = {
  id: "estimate-recovery",
  name: "Estimate recovery",
  description: "Stub. Planned recovery flow for sent estimates that were never accepted.",
  version: "0.1.0",
  settingsSchema,
  defaultSettings: {},
  requiredTools: ["inference.reply"],
  channels: ["sms"],
  stub: true,
};
