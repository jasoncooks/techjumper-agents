import {
  ProviderRequestError,
  type ChatRequest,
  type ModelProvider,
  type ProviderResponse,
} from "../types.js";

export interface OpenAICompatibleOptions {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  sessionHeader?: string;
}

export function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (error instanceof Error && error.message.toLowerCase().includes("aborted"))
  );
}

function retryAfterMs(response: Response): number | undefined {
  return parseRetryAfter(response.headers.get("retry-after"));
}

export class OpenAICompatibleProvider implements ModelProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly sessionHeader?: string;

  constructor(options: OpenAICompatibleOptions) {
    this.name = options.name;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.sessionHeader = options.sessionHeader;
  }

  async chat(request: ChatRequest): Promise<ProviderResponse> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: "system", content: request.system },
        ...request.messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      max_tokens: request.maxTokens ?? 400,
      temperature: 0.2,
    };
    if (request.json) body.response_format = { type: "json_object" };

    const headers: Record<string, string> = {
      authorization: `Bearer ${this.apiKey}`,
      "content-type": "application/json",
    };
    if (this.sessionHeader && request.sessionId) headers[this.sessionHeader] = request.sessionId;

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      });
    } catch (error) {
      if (request.signal?.aborted) {
        throw new ProviderRequestError(`${this.name} request timed out`, "timeout", { cause: error });
      }
      throw new ProviderRequestError(`${this.name} request failed`, "unknown", { cause: error });
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new ProviderRequestError(
        `${this.name} returned ${response.status}: ${text.slice(0, 160)}`,
        "http",
        { status: response.status, retryAfterMs: retryAfterMs(response) },
      );
    }

    const data = (await response.json().catch(() => null)) as
      | {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
        }
      | null;
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || text.length === 0) {
      throw new ProviderRequestError(`${this.name} returned an empty completion`, "bad_response");
    }

    return {
      text,
      model: data?.model ?? this.model,
      usage: {
        inputTokens: data?.usage?.prompt_tokens ?? 0,
        outputTokens: data?.usage?.completion_tokens ?? 0,
        cachedInputTokens: data?.usage?.prompt_tokens_details?.cached_tokens,
      },
    };
  }
}
