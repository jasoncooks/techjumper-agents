import { eq } from "drizzle-orm";
import { createTenantFromTemplate } from "@tj/core";
import { createDb } from "./client.js";
import { phoneNumbers, tenantAgents, tenantConfig, tenants } from "./schema.js";

interface SeedTenant {
  slug: string;
  businessName: string;
  niche: "electrician" | "groomer";
  timezone: string;
  number: string;
  ownerMobile: string;
  bookingUrl: string;
}

const fixtures: SeedTenant[] = [
  {
    slug: "south-boston-electric",
    businessName: "South Boston Electric",
    niche: "electrician",
    timezone: "America/New_York",
    number: "+16175550101",
    ownerMobile: "+16175550191",
    bookingUrl: "https://calendly.com/example-sbe",
  },
  {
    slug: "broadway-dog-grooming",
    businessName: "Broadway Dog Grooming",
    niche: "groomer",
    timezone: "America/New_York",
    number: "+16175550102",
    ownerMobile: "+16175550192",
    bookingUrl: "https://calendly.com/example-bdg",
  },
];

async function seed(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required to seed");
  const { db, pool } = createDb(connectionString);
  try {
    for (const fixture of fixtures) {
      let [tenant] = await db.select().from(tenants).where(eq(tenants.slug, fixture.slug)).limit(1);
      if (!tenant) {
        [tenant] = await db
          .insert(tenants)
          .values({
            slug: fixture.slug,
            businessName: fixture.businessName,
            niche: fixture.niche,
            status: "live",
            timezone: fixture.timezone,
            plan: "starter",
            ownerMobiles: [fixture.ownerMobile],
          })
          .returning();
      } else {
        [tenant] = await db
          .update(tenants)
          .set({
            businessName: fixture.businessName,
            niche: fixture.niche,
            timezone: fixture.timezone,
            ownerMobiles: [fixture.ownerMobile],
            updatedAt: new Date(),
          })
          .where(eq(tenants.id, tenant.id))
          .returning();
      }
      if (!tenant) throw new Error(`failed to seed tenant ${fixture.slug}`);

      await db
        .insert(phoneNumbers)
        .values({ tenantId: tenant.id, e164: fixture.number, purpose: "main" })
        .onConflictDoNothing();

      const template = createTenantFromTemplate(fixture.niche, {
        businessName: fixture.businessName,
        timezone: fixture.timezone,
        ownerMobiles: [fixture.ownerMobile],
        booking: { type: "link", url: fixture.bookingUrl },
      });

      await db
        .insert(tenantConfig)
        .values({ tenantId: tenant.id, config: template.config, version: 1 })
        .onConflictDoNothing();

      for (const agent of template.agents) {
        await db
          .insert(tenantAgents)
          .values({
            tenantId: tenant.id,
            agentId: agent.agentId,
            enabled: agent.enabled,
            settings: {},
          })
          .onConflictDoNothing();
      }

      console.log(`seeded ${fixture.slug} (${tenant.id})`);
    }
  } finally {
    await pool.end();
  }
}

seed().catch((error) => {
  console.error(error);
  process.exit(1);
});
