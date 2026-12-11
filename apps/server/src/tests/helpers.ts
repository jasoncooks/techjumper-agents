import { drain } from "@tj/queue";
import { InferenceRouter, MockProvider, type ModelProvider } from "@tj/inference";
import { MockTransport } from "@tj/messaging";
import { getTestDb, truncateAll, createTestTenant, type TestTenantOptions } from "@tj/db/testing";
import { loadEnv } from "../env.js";
import { createJobHandlers } from "../engine/handlers.js";
import { DefaultConnectorRuntime } from "../connectors/runtime.js";
import type { ServerDeps } from "../engine/types.js";

export interface SetupServerTestOptions {
  providers?: ModelProvider[];
}

export async function setupServerTest(now?: () => Date, options: SetupServerTestOptions = {}) {
  const { db } = await getTestDb();
  await truncateAll(db);
  const env = loadEnv({
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    PUBLIC_BASE_URL: "http://localhost:3000",
    ADMIN_PASSWORD: "test-password",
    ENABLE_SIMULATOR: "true",
    INFERENCE_MODE: "mock",
    SMS_TRANSPORT: "mock",
    SUBCONSCIOUS_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    DEEPSEEK_API_KEY: "",
  });
  const transport = new MockTransport();
  const router = new InferenceRouter({ providers: options.providers ?? [new MockProvider()] });
  const connectors = new DefaultConnectorRuntime(env);
  const deps: ServerDeps = { env, db, transport, router, connectors, ...(now ? { now } : {}) };
  const drainJobs = () => drain(db, { handlers: createJobHandlers(deps), workerId: "test-worker" });
  return {
    db,
    deps,
    transport,
    router,
    connectors,
    drain: drainJobs,
    tenant: (options: TestTenantOptions = {}) => createTestTenant(db, options),
  };
}
