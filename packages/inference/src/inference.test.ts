import test from "node:test";
import assert from "node:assert/strict";
import {
  AllProvidersFailedError,
  InferenceRouter,
  MockProvider,
  estimateCostUsd,
  type ModelCallRecord,
} from "./index.js";

const sleep = async () => undefined;

test("primary timeout falls through to the fallback and logs fallback_used", async () => {
  const records: ModelCallRecord[] = [];
  const primary = new MockProvider({ name: "primary", failureMode: "timeout", failTimes: 10 });
  const fallback = new MockProvider({ name: "fallback" });
  const router = new InferenceRouter({
    providers: [primary, fallback],
    routes: { reply: ["primary", "fallback"] },
    timeoutMs: 10,
    sleep,
    onCall: (record) => {
      records.push(record);
    },
  });

  const result = await router.chat({
    task: "reply",
    system: "INTENT: ask_name\nBUSINESS: Test Co",
    messages: [{ role: "user", content: "hello" }],
  });

  assert.equal(result.provider, "fallback");
  assert.ok(result.text.length > 0);
  assert.ok(records.some((record) => record.provider === "fallback" && record.fallbackUsed === true));
  assert.ok(records.some((record) => record.provider === "primary" && record.error));
});

test("429 retries on the same provider and then succeeds", async () => {
  const provider = new MockProvider({ name: "primary", failureMode: "429", failTimes: 1 });
  const router = new InferenceRouter({
    providers: [provider],
    routes: { reply: ["primary"] },
    sleep,
  });

  const result = await router.chat({
    task: "reply",
    system: "INTENT: ask_need\nBUSINESS: Test Co",
    messages: [{ role: "user", content: "hi" }],
  });

  assert.equal(result.provider, "primary");
  assert.equal(provider.calls, 2);
  assert.equal(result.attempts, 2);
});

test("bad JSON falls through to the next provider", async () => {
  const broken = new MockProvider({ name: "broken", failureMode: "bad_json", failTimes: 1 });
  const good = new MockProvider({ name: "good" });
  const router = new InferenceRouter({
    providers: [broken, good],
    routes: { extract: ["broken", "good"] },
    sleep,
  });

  const result = await router.chat({
    task: "extract",
    system: "Return JSON",
    messages: [{ role: "user", content: "I'm Dana, 123 Dorchester St" }],
    json: true,
  });

  assert.equal(result.provider, "good");
  assert.equal(JSON.parse(result.text).name, "Dana");
});

test("circuit breaker opens after five consecutive failures and skips the provider", async () => {
  const failing = new MockProvider({ name: "failing", failureMode: "500", failTimes: 1000 });
  const router = new InferenceRouter({
    providers: [failing],
    routes: { reply: ["failing"] },
    circuitThreshold: 5,
    sleep,
  });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await assert.rejects(
      () =>
        router.chat({
          task: "reply",
          system: "INTENT: ask_name",
          messages: [{ role: "user", content: "hi" }],
        }),
      AllProvidersFailedError,
    );
  }

  const state = router.getCircuitState("failing");
  assert.ok(state?.openUntil);
  const callsBefore = failing.calls;
  await assert.rejects(
    () =>
      router.chat({
        task: "reply",
        system: "INTENT: ask_name",
        messages: [{ role: "user", content: "hi" }],
      }),
    AllProvidersFailedError,
  );
  assert.equal(failing.calls, callsBefore);
});

test("all providers failing throws a typed error with attempts", async () => {
  const first = new MockProvider({ name: "first", failureMode: "500", failTimes: 10 });
  const second = new MockProvider({ name: "second", failureMode: "timeout", failTimes: 10 });
  const router = new InferenceRouter({
    providers: [first, second],
    routes: { summary: ["first", "second"] },
    timeoutMs: 10,
    sleep,
  });

  await assert.rejects(
    () =>
      router.chat({
        task: "summary",
        system: "Summarize",
        messages: [{ role: "user", content: "hello" }],
      }),
    (error: unknown) => {
      assert.ok(error instanceof AllProvidersFailedError);
      assert.ok(error.attempts.length >= 2);
      return true;
    },
  );
});

test("cost table uses Subconscious and DeepSeek rates", () => {
  const subconscious = estimateCostUsd({
    provider: "subconscious",
    model: "subconscious/deepseek-v4.1-flash-1017",
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
  });
  assert.equal(subconscious, 1.35);
  const deepseek = estimateCostUsd({
    provider: "deepseek",
    model: "deepseek-chat",
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
  });
  assert.equal(deepseek, 1.37);
});
