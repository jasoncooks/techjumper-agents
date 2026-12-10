import type { AgentDefinition } from "@tj/core";
import { handle } from "./handler.js";
import { manifest } from "./manifest.js";
import * as prompts from "./prompts/v1.js";

export const estimateRecoveryAgent: AgentDefinition = {
  manifest,
  prompts: { v1: prompts.v1 },
  currentPromptVersion: prompts.currentPromptVersion,
  handle,
};

export default estimateRecoveryAgent;
