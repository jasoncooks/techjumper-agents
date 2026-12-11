import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { drain } from "@tj/queue";
import { inboundEmails, tenantRepo, tenants, type BookingRow, type TenantRow } from "@tj/db";
import type { InboundEmail } from "@tj/connectors";
import { createJobHandlers } from "../engine/handlers.js";
import type { ServerDeps } from "../engine/types.js";
import { ensureForwardingConnection, ingestInboundEmail } from "./email-ingest.js";

export const INBOUND_EMAIL_SAMPLES = ["hot", "qualified", "junk", "forwarded", "custom"] as const;
export type InboundEmailSample = (typeof INBOUND_EMAIL_SAMPLES)[number];

export interface SimulationSampleDefinition {
  from: string;
  fromName?: string;
  subject: string;
  body: string;
  phones: string[];
  emails: string[];
}

const SAMPLE_DEFINITIONS: Record<Exclude<InboundEmailSample, "custom">, SimulationSampleDefinition> = {
  hot: {
    from: "wordpress@southbostonelectric.example",
    fromName: "South Boston Electric Website",
    subject: "New form submission",
    body: [
      "Name: Dana Ruiz",
      "Phone: (617) 555-0131",
      "Email: dana@example.test",
      "Message: Half the house has no power and we need someone today.",
    ].join("\n"),
    phones: ["+16175550131"],
    emails: ["dana@example.test"],
  },
  qualified: {
    from: "forms@website-forms.example",
    fromName: "Website Forms",
    subject: "Quote request",
    body: [
      "Name: Chris Patel",
      "Phone: (617) 555-0132",
      "Email: chris@example.test",
      "Message: I need a quote for an EV charger install next week.",
    ].join("\n"),
    phones: ["+16175550132"],
    emails: ["chris@example.test"],
  },
  junk: {
    from: "seo@agency.example",
    fromName: "Growth Partners",
    subject: "Rank higher on Google",
    body: "We offer SEO, backlinks, and guest posts for local businesses. Book a call today.",
    phones: [],
    emails: ["seo@agency.example"],
  },
  forwarded: {
    from: "notifications@website-forms.example",
    fromName: "Website Forms",
    subject: "Fwd: Website contact form",
    body: [
      "---------- Forwarded message ---------",
      "From: Elena Morris <elena@example.test>",
      "Date: Tue, Dec 8, 2026 at 9:12 AM",
      "Subject: Website contact form",
      "To: owner@southbostonelectric.example",
      "",
      "Name: Elena Morris",
      "Phone: (617) 555-0133",
      "Email: elena@example.test",
      "Message: The outlet in my hallway stopped working and I would like it fixed this week.",
    ].join("\n"),
    phones: ["+16175550133"],
    emails: ["elena@example.test"],
  },
};

export interface RunInboundEmailSimulationInput {
  tenantSlug: string;
  sample?: InboundEmailSample;
  from?: string;
  fromName?: string;
  subject?: string;
  body?: string;
}

export interface SimulatedSend {
  to: string;
  body: string;
  owner: boolean;
}

export interface RunInboundEmailSimulationResult {
  tenant: TenantRow;
  sample: InboundEmailSample;
  inboundEmailId: string;
  bucket: string | null;
  status: string;
  reason: string | null;
  conversationId: string | null;
  transcript: Array<{
    id: string;
    at: Date;
    direction: "inbound" | "outbound";
    sender: "lead" | "agent" | "owner" | "system";
    body: string;
    agentId: string | null;
  }>;
  booking: BookingRow | null;
  sends: SimulatedSend[];
  ownerAlerts: string[];
  leadSends: string[];
  emailReplies: string[];
}

function sampleDefinition(input: RunInboundEmailSimulationInput): SimulationSampleDefinition {
  const sample = input.sample ?? "hot";
  if (sample !== "custom") return SAMPLE_DEFINITIONS[sample];
  return {
    from: input.from?.trim() || "custom@example.test",
    ...(input.fromName?.trim() ? { fromName: input.fromName.trim() } : {}),
    subject: input.subject?.trim() || "Website contact form",
    body: input.body?.trim() || "",
    phones: [],
    emails: [],
  };
}

export function inboundEmailSample(sample: Exclude<InboundEmailSample, "custom">): SimulationSampleDefinition {
  return SAMPLE_DEFINITIONS[sample];
}

export async function findInstantReplyTenant(deps: ServerDeps, tenantSlug: string): Promise<TenantRow> {
  const [tenant] = await deps.db.select().from(tenants).where(eq(tenants.slug, tenantSlug)).limit(1);
  if (!tenant) throw new Error(`tenant not found: ${tenantSlug}. Run pnpm db:seed first.`);
  return tenant;
}

export async function resetSimulatedInboundLeads(
  deps: ServerDeps,
  tenantId: string,
  definition: SimulationSampleDefinition,
): Promise<void> {
  const repo = tenantRepo(deps.db, tenantId);
  const emails = [...new Set([definition.from.toLowerCase(), ...definition.emails.map((value) => value.toLowerCase())])];
  if (emails.length > 0) {
    await deps.db
      .delete(inboundEmails)
      .where(and(eq(inboundEmails.tenantId, tenantId), inArray(inboundEmails.fromEmail, emails)));
  }
  for (const phone of definition.phones) {
    await repo.deleteContactByPhone(phone);
  }
  for (const email of emails) {
    await repo.deleteContactByEmail(email);
  }
}

function sentMessages(deps: ServerDeps): Array<{ to: string; body: string }> {
  const transport = deps.transport as { sent?: Array<{ to: string; body: string }> };
  return transport.sent ?? [];
}

export async function runInboundEmailSimulation(
  deps: ServerDeps,
  input: RunInboundEmailSimulationInput,
): Promise<RunInboundEmailSimulationResult> {
  const tenant = await findInstantReplyTenant(deps, input.tenantSlug);
  const repo = tenantRepo(deps.db, tenant.id);
  const definition = sampleDefinition(input);
  const sample = input.sample ?? "hot";

  await repo.setAgent("instant-reply", { enabled: true });
  const connection = await ensureForwardingConnection(repo, tenant, deps.env.INBOUND_EMAIL_DOMAIN);
  if (!connection.inboundAddress) throw new Error("forwarding connection has no inbound address");

  await resetSimulatedInboundLeads(deps, tenant.id, definition);

  const email: InboundEmail = {
    externalId: `sim-${sample}-${randomUUID()}`,
    threadId: `sim-thread-${randomUUID()}`,
    from: { email: definition.from.toLowerCase(), ...(definition.fromName ? { name: definition.fromName } : {}) },
    to: [connection.inboundAddress],
    subject: definition.subject,
    text: definition.body,
    receivedAt: new Date(),
  };

  const sentBefore = sentMessages(deps).length;
  const stored = await ingestInboundEmail(deps, tenant, connection, email);
  await drain(deps.db, { handlers: createJobHandlers(deps), workerId: "instant-reply-simulator" });

  const row = await repo.getInboundEmail(stored.row.id);
  const conversation = row?.conversationId ? await repo.getConversation(row.conversationId) : null;
  const messages = conversation ? await repo.getMessages(conversation.id, 200) : [];
  const bookingRows = conversation ? await repo.getBookingsByConversation(conversation.id) : [];
  const sent = sentMessages(deps).slice(sentBefore).map((message) => ({
    to: message.to,
    body: message.body,
    owner: tenant.ownerMobiles.includes(message.to),
  }));

  return {
    tenant,
    sample,
    inboundEmailId: stored.row.id,
    bucket: row?.bucket ?? null,
    status: row?.status ?? "new",
    reason: row?.reason ?? null,
    conversationId: conversation?.id ?? null,
    transcript: messages.map((message) => ({
      id: message.id,
      at: message.createdAt,
      direction: message.direction,
      sender: message.sender,
      body: message.body,
      agentId: message.agentId,
    })),
    booking: bookingRows[0] ?? null,
    sends: sent,
    ownerAlerts: sent.filter((message) => message.owner).map((message) => message.body),
    leadSends: sent.filter((message) => !message.owner).map((message) => message.body),
    emailReplies: deps.connectors?.sentEmails?.(connection.id)?.map((message) => message.text) ?? [],
  };
}
