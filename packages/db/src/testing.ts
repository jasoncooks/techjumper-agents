import { createTenantFromTemplate, type Niche, type TenantConfig } from "@tj/core";
import { sql } from "drizzle-orm";
import { createDb, type DbHandle } from "./client.js";
import { runMigrations } from "./migrate.js";
import { phoneNumbers, tenantAgents, tenantConfig, tenants } from "./schema.js";
import { tenantRepo } from "./tenant-repo.js";

let handle: DbHandle | null = null;
let migrated = false;

export async function getTestDb(): Promise<DbHandle> {
  if (!handle) {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error("TEST_DATABASE_URL is required for database tests");
    handle = createDb(url);
  }
  if (!migrated) {
    await runMigrations(handle.db);
    migrated = true;
  }
  return handle;
}

export async function closeTestDb(): Promise<void> {
  if (!handle) return;
  await handle.pool.end();
  handle = null;
  migrated = false;
}

const TABLES = [
  "inbound_emails",
  "email_connections",
  "calendar_connections",
  "rate_limit_buckets",
  "jobs",
  "pending_owner_changes",
  "audit_log",
  "consent_events",
  "model_calls",
  "event_logs",
  "bookings",
  "owner_messages",
  "messages",
  "conversations",
  "contacts",
  "tenant_agents",
  "phone_numbers",
  "tenant_config",
  "tenants",
];

export async function truncateAll(db: DbHandle["db"]): Promise<void> {
  await db.execute(sql.raw(`truncate table ${TABLES.join(", ")} restart identity cascade`));
}

export interface TestTenantOptions {
  slug?: string;
  businessName?: string;
  niche?: Niche;
  timezone?: string;
  number?: string;
  ownerMobile?: string;
  bookingUrl?: string;
  status?: "registering" | "shadow" | "live" | "paused";
  configOverrides?: Partial<TenantConfig>;
  agents?: Record<string, boolean>;
}

export async function createTestTenant(db: DbHandle["db"], options: TestTenantOptions = {}) {
  const slug = options.slug ?? `tenant-${Math.random().toString(36).slice(2, 10)}`;
  const niche = options.niche ?? "electrician";
  const businessName = options.businessName ?? "Test Electric";
  const timezone = options.timezone ?? "America/New_York";
  const ownerMobile = options.ownerMobile ?? "+16175550191";
  const number = options.number ?? "+16175550101";

  const [tenant] = await db
    .insert(tenants)
    .values({
      slug,
      businessName,
      niche,
      status: options.status ?? "live",
      timezone,
      ownerMobiles: [ownerMobile],
    })
    .returning();
  if (!tenant) throw new Error("failed to create test tenant");

  await db.insert(phoneNumbers).values({ tenantId: tenant.id, e164: number, purpose: "main" });

  const template = createTenantFromTemplate(niche, {
    businessName,
    timezone,
    ownerMobiles: [ownerMobile],
    booking: { type: "link", url: options.bookingUrl ?? "https://calendly.com/example-test" },
    ...options.configOverrides,
  });

  await db.insert(tenantConfig).values({ tenantId: tenant.id, config: template.config, version: 1 });

  const agentToggles = options.agents ?? Object.fromEntries(template.agents.map((a) => [a.agentId, a.enabled]));
  for (const [agentId, enabled] of Object.entries(agentToggles)) {
    await db.insert(tenantAgents).values({ tenantId: tenant.id, agentId, enabled, settings: {} });
  }

  return {
    tenant,
    config: template.config,
    repo: tenantRepo(db, tenant.id),
  };
}
