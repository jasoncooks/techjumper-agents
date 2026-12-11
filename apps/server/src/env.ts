import { z } from "zod";

const boolFromEnv = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}, z.boolean());

export const envSchema = z.object({
  DATABASE_URL: z.string().default(""),
  TEST_DATABASE_URL: z.string().optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.string().default("development"),
  PUBLIC_BASE_URL: z.string().default("http://localhost:3000"),
  MIGRATE_ON_START: boolFromEnv.default(true),
  RUN_WORKER: boolFromEnv.default(true),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_SESSION_SECRET: z.string().optional(),
  ENABLE_SIMULATOR: boolFromEnv.optional(),
  INFERENCE_MODE: z.string().default("auto"),
  INFERENCE_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  SUBCONSCIOUS_API_KEY: z.string().optional(),
  SUBCONSCIOUS_BASE_URL: z.string().default("https://api.subconscious.dev/v1"),
  SUBCONSCIOUS_MODEL: z.string().default("subconscious/deepseek-v4.1-flash-1017"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_REPLY_MODEL: z.string().default("claude-3-5-haiku-latest"),
  ANTHROPIC_SUMMARY_MODEL: z.string().default("claude-3-5-haiku-latest"),
  DEEPSEEK_API_KEY: z.string().optional(),
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
  SMS_TRANSPORT: z.string().default("auto"),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  SIM_OUT: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  CONNECTORS_MODE: z.string().default("mock"),
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),
  CONNECT_LINK_SECRET: z.string().optional(),
  CONNECT_LINK_TTL_HOURS: z.coerce.number().int().positive().default(168),
  EMAIL_POLL_INTERVAL_SECONDS: z.coerce.number().int().positive().default(60),
  GOOGLE_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_OAUTH_CLIENT_ID: z.string().optional(),
  MICROSOFT_OAUTH_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_OAUTH_TENANT: z.string().default("common"),
  ZOHO_OAUTH_CLIENT_ID: z.string().optional(),
  ZOHO_OAUTH_CLIENT_SECRET: z.string().optional(),
  ZOHO_ACCOUNTS_DOMAIN: z.string().default("accounts.zoho.com"),
  INBOUND_EMAIL_DOMAIN: z.string().default("inbound.example.com"),
  INBOUND_EMAIL_PROVIDER: z.string().default("auto"),
  INBOUND_EMAIL_WEBHOOK_SECRET: z.string().optional(),
  CALENDLY_API_BASE: z.string().default("https://api.calendly.com"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const env = envSchema.parse(source);
  if (env.ENABLE_SIMULATOR === undefined) {
    env.ENABLE_SIMULATOR = env.NODE_ENV !== "production";
  }
  return env;
}

export function requireDatabaseUrl(env: Env): string {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  return env.DATABASE_URL;
}
