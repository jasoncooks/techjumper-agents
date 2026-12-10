import type { AgentContext, AgentResult } from "@tj/core";
import { settingsSchema } from "./manifest.js";

export async function handle(ctx: AgentContext): Promise<AgentResult> {
  settingsSchema.parse(ctx.settings);
  return { reply: null };
}
