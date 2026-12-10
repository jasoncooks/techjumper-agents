import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { schema, type Database } from "./schema.js";

export interface DbHandle {
  db: Database;
  pool: Pool;
}

export function createDb(connectionString: string): DbHandle {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export async function resolveTenantByNumber(db: Database, e164: string) {
  const result = await db.execute<{
    id: string;
    slug: string;
    business_name: string;
    niche: "electrician" | "groomer" | "auto_shop" | "contractor";
    status: "registering" | "shadow" | "live" | "paused";
    timezone: string;
    owner_mobiles: string[];
    phone_number_id: string;
  }>(sql`
    select t.id, t.slug, t.business_name, t.niche, t.status, t.timezone, t.owner_mobiles,
           p.id as phone_number_id
    from tenants t
    join phone_numbers p on p.tenant_id = t.id
    where p.e164 = ${e164}
    limit 1
  `);
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    businessName: row.business_name,
    niche: row.niche,
    status: row.status,
    timezone: row.timezone,
    ownerMobiles: row.owner_mobiles,
    phoneNumberId: row.phone_number_id,
  };
}
