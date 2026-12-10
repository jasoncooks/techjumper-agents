import type { Database } from "@tj/db";
import type { InferenceRouter } from "@tj/inference";
import type { SmsTransport } from "@tj/messaging";
import type { Env } from "../env.js";

export interface ServerDeps {
  env: Env;
  db: Database;
  transport: SmsTransport;
  router: InferenceRouter;
  now?: () => Date;
}
