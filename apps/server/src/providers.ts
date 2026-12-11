import { modelCalls, type Database } from "@tj/db";
import {
  AnthropicProvider,
  InferenceRouter,
  MockProvider,
  OpenAICompatibleProvider,
  type ModelCallRecord,
  type ModelProvider,
} from "@tj/inference";
import { MockTransport, TwilioTransport, type SmsTransport } from "@tj/messaging";
import type { Env } from "./env.js";

export function buildProviders(env: Env): ModelProvider[] {
  if (env.INFERENCE_MODE === "mock" || env.NODE_ENV === "test") {
    return [new MockProvider()];
  }

  const providers: ModelProvider[] = [];
  if (env.SUBCONSCIOUS_API_KEY) {
    providers.push(
      new OpenAICompatibleProvider({
        name: "subconscious",
        baseUrl: env.SUBCONSCIOUS_BASE_URL,
        apiKey: env.SUBCONSCIOUS_API_KEY,
        model: env.SUBCONSCIOUS_MODEL,
        sessionHeader: "x-techjumper-session-id",
      }),
    );
  }
  if (env.ANTHROPIC_API_KEY) {
    providers.push(
      new AnthropicProvider({
        apiKey: env.ANTHROPIC_API_KEY,
        replyModel: env.ANTHROPIC_REPLY_MODEL,
        summaryModel: env.ANTHROPIC_SUMMARY_MODEL,
      }),
    );
  }
  if (env.DEEPSEEK_API_KEY) {
    providers.push(
      new OpenAICompatibleProvider({
        name: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: env.DEEPSEEK_API_KEY,
        model: env.DEEPSEEK_MODEL,
      }),
    );
  }

  if (providers.length === 0) providers.push(new MockProvider());
  return providers;
}

export function buildTransport(env: Env): SmsTransport {
  if (env.SMS_TRANSPORT === "mock" || !env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) {
    return new MockTransport();
  }
  return new TwilioTransport({
    accountSid: env.TWILIO_ACCOUNT_SID,
    authToken: env.TWILIO_AUTH_TOKEN,
  });
}

export async function recordModelCall(db: Database, record: ModelCallRecord): Promise<void> {
  await db.insert(modelCalls).values({
    tenantId: record.tenantId ?? null,
    conversationId: record.conversationId ?? null,
    task: record.task,
    provider: record.provider,
    model: record.model,
    latencyMs: record.latencyMs,
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    costUsd: record.costUsd.toFixed(8),
    fallbackUsed: record.fallbackUsed,
    error: record.error ?? null,
  });
}

export function buildRouter(env: Env, db: Database): InferenceRouter {
  return new InferenceRouter({
    providers: buildProviders(env),
    timeoutMs: env.INFERENCE_TIMEOUT_MS,
    onCall: (record) => recordModelCall(db, record),
  });
}
