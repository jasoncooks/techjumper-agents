import { createDb, runMigrations } from "@tj/db";
import { startWorker } from "@tj/queue";
import { assertEncryptionKeyConfigured } from "@tj/connectors";
import { createApp } from "./app.js";
import { loadEnv, requireDatabaseUrl } from "./env.js";
import { buildRouter, buildTransport } from "./providers.js";
import { createJobHandlers } from "./engine/handlers.js";
import { scheduleEmailPolls } from "./instant-reply/poll.js";
import type { ServerDeps } from "./engine/types.js";
import type { RunningWorker } from "@tj/queue";

async function main(): Promise<void> {
  const env = loadEnv();
  assertEncryptionKeyConfigured();
  const databaseUrl = requireDatabaseUrl(env);
  const { db, pool } = createDb(databaseUrl);

  if (env.MIGRATE_ON_START) {
    await runMigrations(db);
  }

  const deps: ServerDeps = {
    env,
    db,
    transport: buildTransport(env),
    router: buildRouter(env, db),
  };

  const app = createApp(deps);
  const server = app.listen(env.PORT, () => {
    console.log(`TechJumper server listening on port ${env.PORT}`);
  });

  let worker: RunningWorker | null = null;
  if (env.RUN_WORKER) {
    worker = startWorker({ db, handlers: createJobHandlers(deps), pollMs: 1000 });
    console.log(`queue worker started as ${worker.workerId}`);
  }

  const pollTimer = setInterval(() => {
    scheduleEmailPolls(deps).catch((error) => {
      console.error("email poll scheduling failed", error);
    });
  }, env.EMAIL_POLL_INTERVAL_SECONDS * 1000);
  scheduleEmailPolls(deps).catch((error) => {
    console.error("email poll scheduling failed", error);
  });

  const shutdown = async (signal: string) => {
    console.log(`received ${signal}, shutting down`);
    clearInterval(pollTimer);
    if (worker) await worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
