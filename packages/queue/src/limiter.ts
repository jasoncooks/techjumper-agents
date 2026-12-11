import { sql } from "drizzle-orm";
import type { Database } from "@tj/db";

export interface RateLimitOptions {
  tenantLimitPerMinute?: number;
  recipientLimitPerMinute?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  tenantCount: number;
  recipientCount: number;
}

function windowStartFor(now: Date): Date {
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000);
}

export async function checkAndConsumeRateLimit(
  db: Database,
  input: { tenantId: string; recipient: string; now?: Date },
  options: RateLimitOptions = {},
): Promise<RateLimitResult> {
  const tenantLimit = options.tenantLimitPerMinute ?? 30;
  const recipientLimit = options.recipientLimitPerMinute ?? 6;
  const now = input.now ?? new Date();
  const windowStart = windowStartFor(now);
  const recipientKey = `recipient:${input.recipient}`;

  const result = await db.transaction(async (tx) => {
    const tenantRows = await tx.execute<{ count: number }>(sql`
      insert into rate_limit_buckets (tenant_id, bucket_key, window_start, count)
      values (${input.tenantId}, 'tenant', ${windowStart}, 1)
      on conflict (tenant_id, bucket_key, window_start)
      do update set count = rate_limit_buckets.count + 1
      returning count
    `);
    const recipientRows = await tx.execute<{ count: number }>(sql`
      insert into rate_limit_buckets (tenant_id, bucket_key, window_start, count)
      values (${input.tenantId}, ${recipientKey}, ${windowStart}, 1)
      on conflict (tenant_id, bucket_key, window_start)
      do update set count = rate_limit_buckets.count + 1
      returning count
    `);
    const tenantCount = Number(tenantRows.rows[0]?.count ?? 0);
    const recipientCount = Number(recipientRows.rows[0]?.count ?? 0);
    return { tenantCount, recipientCount };
  });

  const allowed = result.tenantCount <= tenantLimit && result.recipientCount <= recipientLimit;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + 60_000 - now.getTime()) / 1000));
  return { allowed, retryAfterSeconds, ...result };
}
