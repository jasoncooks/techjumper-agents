import type { ZodTypeAny } from "zod";
import type {
  ContactView,
  ConversationStatus,
  ConversationView,
  LeadFields,
  MessageView,
  TenantIdentity,
} from "./types.js";
import type { TenantConfig } from "./tenant-config.js";

export type InferenceTask = "reply" | "extract" | "summary" | "photo";

export interface InferenceMessage {
  role: "user" | "assistant";
  content: string;
}

export interface InferRequest {
  task: InferenceTask;
  system: string;
  messages: InferenceMessage[];
  maxTokens?: number;
  json?: boolean;
  sessionId?: string;
}

export interface InferResponse {
  text: string;
  provider?: string;
  model?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
  };
}

export type InferFunction = (request: InferRequest) => Promise<InferResponse>;

export interface AgentManifest {
  id: string;
  name: string;
  description: string;
  version: string;
  settingsSchema: ZodTypeAny;
  defaultSettings: unknown;
  requiredTools: string[];
  channels: ("sms" | "voice" | "form" | "email")[];
  stub?: boolean;
}

export interface BookingInput {
  slotStart?: Date | null;
  slotText: string;
  bookingLink?: string | null;
  link?: string | null;
  status?: "pending" | "confirmed" | "cancelled";
}

export interface AgentContext {
  tenant: TenantIdentity;
  config: TenantConfig;
  settings: Record<string, unknown>;
  conversation: ConversationView;
  contact: ContactView;
  messages: MessageView[];
  inbound: {
    body: string;
    kind: "missed_call" | "sms";
    at: Date;
  };
  now: Date;
  infer: InferFunction;
  log: (level: "info" | "warn" | "error", type: string, message: string, data?: unknown) => void;
}

export interface AgentResult {
  reply?: string | null;
  fields?: Partial<LeadFields>;
  nextAgent?: string | null;
  status?: ConversationStatus;
  booking?: BookingInput | null;
  ownerAlert?: "lead" | "booking" | null;
  handoff?: boolean;
}

export interface AgentDefinition {
  manifest: AgentManifest;
  prompts: Record<string, string | ((ctx: AgentContext) => string)>;
  currentPromptVersion: string;
  handle(ctx: AgentContext): Promise<AgentResult>;
}

export function promptFor(agent: AgentDefinition, ctx: AgentContext): string {
  const prompt = agent.prompts[agent.currentPromptVersion] ?? "";
  return typeof prompt === "function" ? prompt(ctx) : prompt;
}
