import { z } from "zod";

const boolFromString = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}, z.boolean());

const optionalString = z.string().min(1).optional();

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  PUBLIC_BASE_URL: z.string().url().optional(),
  DATABASE_URL: z.string().optional(),
  TEST_DATABASE_URL: z.string().optional(),
  MIGRATE_ON_START: boolFromString.default(true),
  RUN_WORKER: boolFromString.default(true),
  ADMIN_PASSWORD: optionalString,
  ADMIN_SESSION_SECRET: optionalString,
  ENABLE_SIMULATOR: boolFromString.optional(),
  INFERENCE_MODE: z.enum(["auto", "mock", "live"]).default("auto"),
  INFERENCE_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  SUBCONSCIOUS_API_KEY: optionalString,
  SUBCONSCIOUS_BASE_URL: z.string().url().default("https://api.subconscious.dev/v1"),
  SUBCONSCIOUS_MODEL: z.string().default("subconscious/deepseek-v4.1-flash-1017"),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_REPLY_MODEL: z.string().default("claude-3-5-haiku-latest"),
  ANTHROPIC_SUMMARY_MODEL: z.string().default("claude-3-5-haiku-latest"),
  DEEPSEEK_API_KEY: optionalString,
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
  SMS_TRANSPORT: z.enum(["auto", "mock", "twilio"]).default("auto"),
  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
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
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }
  return env.DATABASE_URL;
}
