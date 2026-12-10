import type { AgentContext } from "@tj/core";

export const currentPromptVersion = "v1";

export const v1 = (ctx: AgentContext): string => `Placeholder estimate recovery prompt for ${ctx.config.businessName}.
This agent is a stub and does not send messages yet.`;
