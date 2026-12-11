import { randomBytes } from "node:crypto";
import { contentHashForEmail, type InboundEmail } from "@tj/connectors";
import { enqueue } from "@tj/queue";
import { tenantRepo } from "@tj/db";
import type { EmailConnectionRow, InboundEmailRow, TenantRepo, TenantRow } from "@tj/db";
import type { ServerDeps } from "../engine/types.js";

export function generateInboundAddress(slug: string, domain: string): string {
  const safeSlug = slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "business";
  const random = randomBytes(8).toString("hex").replace(/[^a-z0-9]/g, "").slice(0, 6);
  return `leads-${safeSlug}-${random}@${domain}`;
}

export async function ensureForwardingConnection(
  repo: TenantRepo,
  tenant: TenantRow,
  domain: string,
): Promise<EmailConnectionRow> {
  const existing = await repo.getEmailConnectionByProvider("forwarding");
  if (existing?.inboundAddress) return existing;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await repo.upsertEmailConnection({
        provider: "forwarding",
        status: "connected",
        accountEmail: null,
        inboundAddress: generateInboundAddress(tenant.slug, domain),
        scopes: [],
        syncState: {},
      });
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
  throw new Error("failed to create forwarding address");
}

export async function ingestInboundEmail(
  deps: ServerDeps,
  tenant: TenantRow,
  connection: EmailConnectionRow,
  email: InboundEmail,
): Promise<{ row: InboundEmailRow; duplicate: boolean }> {
  const repo = tenantRepoFor(deps, tenant.id);
  const contentHash = contentHashForEmail(email);
  const result = await repo.insertInboundEmail({
    connectionId: connection.id,
    provider: connection.provider,
    externalId: email.externalId,
    contentHash,
    threadId: email.threadId ?? null,
    fromEmail: email.from.email,
    fromName: email.from.name ?? null,
    replyTo: email.replyTo ?? null,
    subject: email.subject,
    bodyText: email.text,
    receivedAt: email.receivedAt,
  });
  if (result.duplicate) {
    if (result.row.status === "new") {
      await repo.updateInboundEmail(result.row.id, { status: "duplicate", reason: "duplicate inbound email" });
    }
    return result;
  }
  await enqueue(deps.db, {
    type: "process_inbound_email",
    tenantId: tenant.id,
    idempotencyKey: `inbound-email:${result.row.id}`,
    payload: { tenantId: tenant.id, inboundEmailId: result.row.id },
  });
  return result;
}

function tenantRepoFor(deps: ServerDeps, tenantId: string) {
  return tenantRepo(deps.db, tenantId);
}
