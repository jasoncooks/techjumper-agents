import type { AgentContext, AgentResult } from "@tj/core";
import { settingsSchema, type IntakeSettings } from "./manifest.js";

export async function handle(ctx: AgentContext): Promise<AgentResult> {
  const settings: IntakeSettings = settingsSchema.parse(ctx.settings);

  if (ctx.inbound.kind === "missed_call") {
    const reply =
      settings.openingText ??
      `${ctx.config.businessName}: Hi, this is our automated assistant. Sorry we missed your call. How can we help? Reply STOP to opt out.`;
    return {
      reply,
      nextAgent: "qualify",
      status: "active",
    };
  }

  const reply =
    settings.acknowledgeText ??
    `${ctx.config.businessName}: Thanks for texting. This is our automated assistant. How can we help? Reply STOP to opt out.`;

  return {
    reply,
    nextAgent: "qualify",
    status: "active",
  };
}
