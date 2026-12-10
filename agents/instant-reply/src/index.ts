import type { AgentDefinition } from "@tj/core";
import { handle } from "./handler.js";
import { manifest } from "./manifest.js";
import * as prompts from "./prompts/v1.js";

export { extractLead, extractLeadDeterministic, isNoReplySender, normalizePhone } from "./extract.js";
export type { ExtractedLead, InboundEmailForExtraction } from "./extract.js";
export { sortLead } from "./sorter.js";
export type { LeadBucket, SortInput, SortResult } from "./sorter.js";
export { matchOfferedSlot, parseSlotChoice } from "./handler.js";
export type { OfferedSlot } from "./handler.js";
export { defaultSettings, manifest, settingsSchema } from "./manifest.js";
export type { InstantReplySettings } from "./manifest.js";

export const instantReplyAgent: AgentDefinition = {
  manifest,
  prompts: { v1: prompts.v1 },
  currentPromptVersion: prompts.currentPromptVersion,
  handle,
};

export default instantReplyAgent;
