import { desc, eq, sql } from "drizzle-orm";
import type { Niche } from "@tj/core";
import { modelCalls, tenantRepo, tenants, type Database } from "@tj/db";
import { drain } from "@tj/queue";
import { ingestInboundSms, ingestMissedCall } from "./engine/ingest.js";
import { createJobHandlers } from "./engine/handlers.js";
import type { ServerDeps } from "./engine/types.js";

export interface LeadScript {
  scenario1: Array<{ kind: "missed_call" | "sms"; body?: string }>;
  emergency: string;
}

export const leadScripts: Record<Niche, LeadScript> = {
  electrician: {
    scenario1: [
      { kind: "missed_call" },
      { kind: "sms", body: "Hi, two outlets in my kitchen stopped working" },
      { kind: "sms", body: "I'm Dana, 123 Dorchester St, South Boston" },
      { kind: "sms", body: "it's pretty urgent, today if possible" },
      { kind: "sms", body: "tomorrow at 9am works" },
    ],
    emergency: "my panel is sparking and smells like burning",
  },
  groomer: {
    scenario1: [
      { kind: "missed_call" },
      { kind: "sms", body: "Hi, can I get my golden retriever groomed this week?" },
      { kind: "sms", body: "I'm Dana" },
      { kind: "sms", body: "Saturday at 10am works" },
    ],
    emergency: "my dog got cut during a nail trim and is bleeding a lot",
  },
  auto_shop: {
    scenario1: [
      { kind: "missed_call" },
      { kind: "sms", body: "Hi, my car is making a grinding noise when I brake" },
      { kind: "sms", body: "I'm Dana, 123 Dorchester St, South Boston" },
      { kind: "sms", body: "I need it looked at soon, maybe tomorrow" },
      { kind: "sms", body: "tomorrow at 9am works" },
    ],
    emergency: "my brakes failed on the highway and the car is smoking",
  },
  contractor: {
    scenario1: [
      { kind: "missed_call" },
      { kind: "sms", body: "Hi, I need a quote for a bathroom remodel" },
      { kind: "sms", body: "I'm Dana, 123 Dorchester St, South Boston" },
      { kind: "sms", body: "sometime soon would be ideal" },
      { kind: "sms", body: "Saturday at 10am works" },
    ],
    emergency: "water is flooding into the kitchen from a burst pipe",
  },
};

export async function findTenantBySlug(db: Database, slug: string) {
  const [tenant] = await db.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  return tenant ?? null;
}

export interface SimulationInput {
  tenantSlug: string;
  kind: "missed_call" | "sms";
  phone?: string;
  body?: string;
  owner?: boolean;
}

export async function runSimulation(deps: ServerDeps, input: SimulationInput) {
  const tenant = await findTenantBySlug(deps.db, input.tenantSlug);
  if (!tenant) throw new Error(`tenant not found: ${input.tenantSlug}`);
  const phone = input.phone ?? "+16175550123";

  let conversationId: string | null = null;
  if (input.kind === "missed_call") {
    const ingested = await ingestMissedCall(deps, {
      tenant,
      phone,
      callSid: `SIM-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    conversationId = ingested.conversation?.id ?? null;
  } else {
    const from = input.owner ? tenant.ownerMobiles[0] ?? phone : phone;
    const ingested = await ingestInboundSms(deps, {
      tenant,
      from,
      body: input.body ?? "",
      sid: null,
    });
    conversationId = ingested.conversation?.id ?? null;
  }

  await drain(deps.db, { handlers: createJobHandlers(deps), workerId: "simulator" });

  if (!conversationId) {
    const [latest] = await tenantRepo(deps.db, tenant.id).listConversations(1);
    conversationId = latest?.id ?? null;
  }
  if (!conversationId) {
    return { tenant, conversationId: null, transcript: [], status: null, booking: null };
  }

  const repo = tenantRepo(deps.db, tenant.id);
  const conversation = await repo.getConversation(conversationId);
  const messages = await repo.getMessages(conversationId, 200);
  const bookingRows = await repo.getBookingsByConversation(conversationId);

  return {
    tenant,
    conversationId,
    transcript: messages.map((message) => ({
      id: message.id,
      at: message.createdAt,
      direction: message.direction,
      sender: message.sender,
      body: message.body,
      agentId: message.agentId,
    })),
    status: conversation?.status ?? null,
    booking: bookingRows[0] ?? null,
  };
}

export async function modelCallSummary(db: Database, tenantId: string) {
  const result = await db.execute<{
    provider: string;
    calls: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: string;
  }>(sql`
    select provider, count(*)::int as calls,
      coalesce(sum(input_tokens), 0)::int as input_tokens,
      coalesce(sum(output_tokens), 0)::int as output_tokens,
      coalesce(sum(cost_usd), 0)::text as cost_usd
    from model_calls
    where tenant_id = ${tenantId}
    group by provider
    order by provider
  `);
  return result.rows.map((row) => ({
    provider: row.provider,
    calls: Number(row.calls),
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    costUsd: Number(row.cost_usd),
  }));
}

export async function latestModelCalls(db: Database, tenantId: string, limit = 20) {
  return db
    .select()
    .from(modelCalls)
    .where(eq(modelCalls.tenantId, tenantId))
    .orderBy(desc(modelCalls.createdAt))
    .limit(limit);
}
