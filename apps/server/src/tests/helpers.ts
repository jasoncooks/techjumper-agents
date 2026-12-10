import { drain } from "@tj/queue";
import { InferenceRouter, MockProvider } from "@tj/inference";
import { MockTransport } from "@tj/messaging";
import { getTestDb, truncateAll, createTestTenant, type TestTenantOptions } from "@tj/db/testing";
import { loadEnv } from "../env.js";
import { createJobHandlers } from "../engine/handlers.js";
import type { ServerDeps } from "../engine/types.js";

export async function setupServerTest(now?: () => Date) {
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
  });
  const transport = new MockTransport();
  const router = new InferenceRouter({ providers: [new MockProvider()] });
  const deps: ServerDeps = { env, db, transport, router, ...(now ? { now } : {}) };
  const drainJobs = () => drain(db, { handlers: createJobHandlers(deps), workerId: "test-worker" });
  return {
    db,
    deps,
    transport,
    router,
    drain: drainJobs,
    tenant: (options: TestTenantOptions = {}) => createTestTenant(db, options),
  };
}
