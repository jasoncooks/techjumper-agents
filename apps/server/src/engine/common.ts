import {
  createTenantFromTemplate,
  tenantConfigSchema,
  type TenantConfig,
  type TenantIdentity,
} from "@tj/core";
import type { ContactRow, ConversationRow, TenantRow, TenantRepo } from "@tj/db";

export function normalizePhone(input: string): string {
  const digits = input.replace(/[^\d]/g, "");
  if (input.trim().startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : input.trim();
}

export function tenantIdentity(tenant: TenantRow): TenantIdentity {
  return {
    id: tenant.id,
    slug: tenant.slug,
    businessName: tenant.businessName,
    niche: tenant.niche,
    timezone: tenant.timezone,
    status: tenant.status,
    ownerMobiles: tenant.ownerMobiles,
  };
}

export async function loadConfig(repo: TenantRepo, tenant: TenantRow): Promise<TenantConfig> {
  const stored = await repo.getConfig();
  if (stored) return tenantConfigSchema.parse(stored.config);
  const fallback = createTenantFromTemplate(tenant.niche, {
    businessName: tenant.businessName,
    timezone: tenant.timezone,
    ownerMobiles: tenant.ownerMobiles,
  });
  return fallback.config;
}

export function contactView(contact: ContactRow) {
  return {
    id: contact.id,
    tenantId: contact.tenantId,
    phone: contact.phone,
    email: contact.email,
    name: contact.name,
    optedOut: contact.optedOut,
    optedOutAt: contact.optedOutAt,
    source: contact.source,
    firstContactAt: contact.firstContactAt,
  };
}

export function conversationView(conversation: ConversationRow) {
  return {
    id: conversation.id,
    tenantId: conversation.tenantId,
    contactId: conversation.contactId,
    status: conversation.status,
    channel: conversation.channel,
    source: conversation.source,
    currentAgent: conversation.currentAgent,
    fields: conversation.fields,
    ownerTakeover: conversation.ownerTakeover,
    lastMessageAt: conversation.lastMessageAt,
    createdAt: conversation.createdAt,
  };
}

export function mergeSettings(
  defaults: unknown,
  overrides: unknown,
): Record<string, unknown> {
  const base = defaults && typeof defaults === "object" && !Array.isArray(defaults) ? (defaults as Record<string, unknown>) : {};
  const extra = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? (overrides as Record<string, unknown>) : {};
  return { ...base, ...extra };
}

export function isOwnerNumber(tenant: TenantRow, phone: string): boolean {
  const normalized = normalizePhone(phone);
  return tenant.ownerMobiles.some((mobile) => normalizePhone(mobile) === normalized);
}
