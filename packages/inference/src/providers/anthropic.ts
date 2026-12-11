import {
  ProviderRequestError,
  type ChatRequest,
  type ModelProvider,
  type ProviderResponse,
} from "../types.js";
import { isAbortError, parseRetryAfter } from "./openai-compatible.js";

export interface AnthropicOptions {
  apiKey: string;
  replyModel: string;
  summaryModel: string;
  baseUrl?: string;
}

interface AnthropicResponse {
  model?: string;
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
}

export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  private readonly apiKey: string;
  private readonly replyModel: string;
  private readonly summaryModel: string;
  private readonly baseUrl: string;

  constructor(options: AnthropicOptions) {
    this.apiKey = options.apiKey;
    this.replyModel = options.replyModel;
    this.summaryModel = options.summaryModel;
    this.baseUrl = (options.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
  }

  async chat(request: ChatRequest): Promise<ProviderResponse> {
    const model = request.task === "summary" ? this.summaryModel : this.replyModel;
    const body = {
      model,
      system: request.system,
      messages: request.messages,
      max_tokens: request.maxTokens ?? 500,
    };

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
        signal: request.signal,
      });
    } catch (error) {
      if (isAbortError(error)) throw new ProviderRequestError("anthropic timed out", "timeout", { cause: error });
      throw new ProviderRequestError("anthropic request failed", "unknown", { cause: error });
    }

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new ProviderRequestError(`anthropic returned ${response.status}: ${text.slice(0, 200)}`, "http", {
        status: response.status,
        retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
      });
    }

    let data: AnthropicResponse;
    try {
      data = (await response.json()) as AnthropicResponse;
    } catch (error) {
      throw new ProviderRequestError("anthropic returned invalid JSON", "bad_response", { cause: error });
    }

    const text = (data.content ?? [])
      .filter((block) => block.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (!text) throw new ProviderRequestError("anthropic returned an empty completion", "bad_response");

    return {
      text,
      model: data.model ?? model,
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
        cachedInputTokens: data.usage?.cache_read_input_tokens,
      },
    };
  }
}
