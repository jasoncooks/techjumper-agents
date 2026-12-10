export type InferenceTask = "reply" | "extract" | "summary" | "photo";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  task: InferenceTask;
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  json?: boolean;
  sessionId?: string;
  tenantId?: string;
  conversationId?: string;
  signal?: AbortSignal;
}

export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
}

export interface ProviderResponse {
  text: string;
  model: string;
  usage: ProviderUsage;
}

export interface ModelProvider {
  name: string;
  chat(request: ChatRequest): Promise<ProviderResponse>;
}

export type ProviderErrorKind = "timeout" | "http" | "bad_json" | "bad_response" | "unknown";

export class ProviderRequestError extends Error {
  kind: ProviderErrorKind;
  status?: number;
  retryAfterMs?: number;

  constructor(message: string, kind: ProviderErrorKind, options: { status?: number; retryAfterMs?: number; cause?: unknown } = {}) {
    super(message);
    this.name = "ProviderRequestError";
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    if (options.cause !== undefined) this.cause = options.cause;
  }
}

export class AllProvidersFailedError extends Error {
  attempts: ModelCallRecord[];

  constructor(message: string, attempts: ModelCallRecord[]) {
    super(message);
    this.name = "AllProvidersFailedError";
    this.attempts = attempts;
  }
}

export interface ModelCallRecord {
  tenantId?: string;
  conversationId?: string;
  task: InferenceTask;
  provider: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  costUsd: number;
  fallbackUsed: boolean;
  error?: string;
}

export interface ChatResult {
  text: string;
  provider: string;
  model: string;
  usage: ProviderUsage;
  attempts: number;
}

export function isRetryable(error: unknown): boolean {
  if (!(error instanceof ProviderRequestError)) return false;
  if (error.kind === "timeout") return true;
  if (error.kind === "http" && error.status !== undefined) {
    return error.status === 429 || error.status >= 500;
  }
  return false;
}
