import { estimateCostUsd } from "./costs.js";
import { routeFor, defaultRoutes } from "./routes.js";
import {
  AllProvidersFailedError,
  ProviderRequestError,
  isRetryable,
  type ChatRequest,
  type ChatResult,
  type ModelCallRecord,
  type ModelProvider,
  type ProviderResponse,
} from "./types.js";

export interface RouterOptions {
  providers: ModelProvider[];
  routes?: Record<string, string[]>;
  timeoutMs?: number;
  onCall?: (record: ModelCallRecord) => void | Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  circuitThreshold?: number;
  circuitCooldownMs?: number;
}

interface CircuitState {
  consecutiveFailures: number;
  openUntil?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function modelName(provider: ModelProvider): string {
  const candidate = provider as unknown as { model?: string; replyModel?: string };
  return candidate.model ?? candidate.replyModel ?? provider.name;
}

export class InferenceRouter {
  private readonly providers = new Map<string, ModelProvider>();
  private readonly routes: Record<string, string[]>;
  private readonly timeoutMs: number;
  private readonly onCall?: (record: ModelCallRecord) => void | Promise<void>;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly circuitThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly circuits = new Map<string, CircuitState>();

  constructor(options: RouterOptions) {
    for (const provider of options.providers) this.providers.set(provider.name, provider);
    this.routes = options.routes ?? defaultRoutes;
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.onCall = options.onCall;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.circuitThreshold = options.circuitThreshold ?? 5;
    this.circuitCooldownMs = options.circuitCooldownMs ?? 120_000;
  }

  providerNames(): string[] {
    return [...this.providers.keys()];
  }

  getCircuitState(name: string): CircuitState | undefined {
    const state = this.circuits.get(name);
    return state ? { ...state } : undefined;
  }

  private circuitFor(name: string): CircuitState {
    let state = this.circuits.get(name);
    if (!state) {
      state = { consecutiveFailures: 0 };
      this.circuits.set(name, state);
    }
    if (state.openUntil !== undefined && state.openUntil <= this.now()) {
      state.openUntil = undefined;
      state.consecutiveFailures = 0;
    }
    return state;
  }

  private recordFailure(name: string): void {
    const state = this.circuitFor(name);
    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= this.circuitThreshold) {
      state.openUntil = this.now() + this.circuitCooldownMs;
    }
  }

  private recordSuccess(name: string): void {
    const state = this.circuitFor(name);
    state.consecutiveFailures = 0;
    state.openUntil = undefined;
  }

  private async emit(record: ModelCallRecord): Promise<void> {
    if (!this.onCall) return;
    try {
      await this.onCall(record);
    } catch {
      // Logging must never fail a model call.
    }
  }

  async chat(request: ChatRequest): Promise<ChatResult> {
    const route = routeFor(request.task, this.routes);
    let ordered = route.map((name) => this.providers.get(name)).filter((p): p is ModelProvider => Boolean(p));
    if (ordered.length === 0 && this.providers.size > 0) {
      ordered = [...this.providers.values()];
    }
    const available = ordered.filter((provider) => {
      const state = this.circuitFor(provider.name);
      return state.openUntil === undefined;
    });

    if (available.length === 0) {
      throw new AllProvidersFailedError(
        `no inference providers available for task ${request.task}${ordered.length > 0 ? " (circuit open)" : ""}`,
        [],
      );
    }

    const attempts: ModelCallRecord[] = [];
    let fallbackUsed = false;

    for (let index = 0; index < available.length; index += 1) {
      const provider = available[index] as ModelProvider;
      const isFallback = index > 0;
      if (isFallback) fallbackUsed = true;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const started = this.now();
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let response: ProviderResponse;
        try {
          const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new ProviderRequestError(`${provider.name} timed out after ${this.timeoutMs}ms`, "timeout"));
            }, this.timeoutMs);
          });
          response = await Promise.race([
            provider.chat({ ...request, signal: controller.signal }),
            timeout,
          ]);
          if (timer) clearTimeout(timer);

          if (request.json) {
            try {
              JSON.parse(response.text);
            } catch {
              throw new ProviderRequestError(`${provider.name} returned invalid JSON`, "bad_json");
            }
          }

          const latencyMs = Math.max(0, this.now() - started);
          const record: ModelCallRecord = {
            tenantId: request.tenantId,
            conversationId: request.conversationId,
            task: request.task,
            provider: provider.name,
            model: response.model,
            latencyMs,
            inputTokens: response.usage.inputTokens,
            outputTokens: response.usage.outputTokens,
            cachedInputTokens: response.usage.cachedInputTokens,
            costUsd: estimateCostUsd({
              provider: provider.name,
              model: response.model,
              inputTokens: response.usage.inputTokens,
              outputTokens: response.usage.outputTokens,
              cachedInputTokens: response.usage.cachedInputTokens,
            }),
            fallbackUsed,
          };
          this.recordSuccess(provider.name);
          await this.emit(record);
          return {
            text: response.text,
            provider: provider.name,
            model: response.model,
            usage: response.usage,
            attempts: attempt + 1,
          };
        } catch (error) {
          if (timer) clearTimeout(timer);
          const latencyMs = Math.max(0, this.now() - started);
          const rejected = error instanceof ProviderRequestError
            ? error
            : new ProviderRequestError(
                error instanceof Error ? error.message : "unknown provider error",
                "unknown",
                { cause: error },
              );
          this.recordFailure(provider.name);
          const record: ModelCallRecord = {
            tenantId: request.tenantId,
            conversationId: request.conversationId,
            task: request.task,
            provider: provider.name,
            model: modelName(provider),
            latencyMs,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            fallbackUsed,
            error: rejected.message,
          };
          attempts.push(record);
          await this.emit(record);

          const canRetry = isRetryable(rejected) && attempt === 0;
          if (canRetry) {
            const wait = Math.min(rejected.retryAfterMs ?? 0, 2000);
            if (wait > 0) await this.sleep(wait);
            continue;
          }
          break;
        }
      }
    }

    throw new AllProvidersFailedError(
      `all inference providers failed for task ${request.task}`,
      attempts,
    );
  }
}
