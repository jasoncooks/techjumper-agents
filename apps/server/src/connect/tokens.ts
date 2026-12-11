import { createHash } from "node:crypto";
import { signConnectToken, verifyConnectToken, type ConnectTokenPayload } from "@tj/connectors";
import { tenantRepo, type TenantRow } from "@tj/db";
import type { Database } from "@tj/db";
import type { Env } from "../env.js";

export function connectSecret(env: Env): string {
  if (env.CONNECT_LINK_SECRET) return env.CONNECT_LINK_SECRET;
  if (env.NODE_ENV === "production") throw new Error("CONNECT_LINK_SECRET is required in production");
  return createHash("sha256")
    .update(`connect:${env.ADMIN_SESSION_SECRET ?? env.ADMIN_PASSWORD ?? "development"}`)
    .digest("hex");
}

export function createConnectLink(env: Env, tenant: TenantRow): { url: string; expiresAt: Date } {
  const signed = signConnectToken({
    secret: connectSecret(env),
    tenantId: tenant.id,
    version: tenant.connectLinkVersion,
    ttlHours: env.CONNECT_LINK_TTL_HOURS,
  });
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, "");
  return { url: `${base}/connect/${signed.token}`, expiresAt: signed.expiresAt };
}

export async function resolveConnectToken(
  db: Database,
  env: Env,
  token: string,
): Promise<
  | { ok: true; payload: ConnectTokenPayload; tenant: TenantRow }
  | { ok: false; reason: string; tenant: TenantRow | null }
> {
  const decoded = verifyConnectToken(token, { secret: connectSecret(env) });
  if (!decoded.ok) return { ok: false, reason: decoded.reason, tenant: null };
  const repo = tenantRepo(db, decoded.payload.tenantId);
  const tenant = await repo.getTenant();
  if (!tenant) return { ok: false, reason: "tenant_missing", tenant: null };
  if (decoded.payload.v !== tenant.connectLinkVersion) {
    return { ok: false, reason: "revoked", tenant };
  }
  return { ok: true, payload: decoded.payload, tenant };
}
