import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const CONNECT_PURPOSE = "connect";

export interface ConnectTokenPayload {
  tenantId: string;
  purpose: typeof CONNECT_PURPOSE;
  exp: number;
  iat: number;
  nonce: string;
  v: number;
}

export type VerifyResult<T> = { ok: true; payload: T } | { ok: false; reason: string };

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function decodePayload<T>(token: string, secret: string): VerifyResult<T> {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return { ok: false, reason: "malformed" };
  const expected = sign(secret, encoded);
  if (!safeEqual(expected, signature)) return { ok: false, reason: "tampered" };
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as T;
    return { ok: true, payload };
  } catch {
    return { ok: false, reason: "malformed" };
  }
}

export function signConnectToken(input: {
  secret: string;
  tenantId: string;
  version: number;
  ttlHours?: number;
  now?: number;
}): { token: string; expiresAt: Date; payload: ConnectTokenPayload } {
  const now = input.now ?? Date.now();
  const payload: ConnectTokenPayload = {
    tenantId: input.tenantId,
    purpose: CONNECT_PURPOSE,
    exp: now + (input.ttlHours ?? 168) * 60 * 60 * 1000,
    iat: now,
    nonce: randomBytes(16).toString("base64url"),
    v: input.version,
  };
  // Compact keys keep the full link inside one 320 character SMS.
  const encoded = base64url(
    JSON.stringify({ t: payload.tenantId, p: payload.purpose, e: payload.exp, n: payload.nonce, v: payload.v }),
  );
  return { token: `${encoded}.${sign(input.secret, encoded)}`, expiresAt: new Date(payload.exp), payload };
}

interface CompactConnectPayload {
  t?: string;
  p?: string;
  e?: number;
  n?: string;
  v?: number;
  tenantId?: string;
  purpose?: string;
  exp?: number;
  nonce?: string;
}

export function verifyConnectToken(
  token: string,
  input: { secret: string; now?: number; expectedTenantId?: string; currentVersion?: number },
): VerifyResult<ConnectTokenPayload> {
  const decoded = decodePayload<CompactConnectPayload>(token, input.secret);
  if (!decoded.ok) return decoded;
  const raw = decoded.payload;
  const payload: ConnectTokenPayload = {
    tenantId: raw.t ?? raw.tenantId ?? "",
    purpose: (raw.p ?? raw.purpose ?? "") as typeof CONNECT_PURPOSE,
    exp: raw.e ?? raw.exp ?? 0,
    iat: 0,
    nonce: raw.n ?? raw.nonce ?? "",
    v: raw.v ?? 0,
  };
  if (payload.purpose !== CONNECT_PURPOSE) return { ok: false, reason: "wrong_purpose" };
  if (typeof payload.exp !== "number" || payload.exp <= (input.now ?? Date.now())) return { ok: false, reason: "expired" };
  if (input.expectedTenantId && payload.tenantId !== input.expectedTenantId) return { ok: false, reason: "wrong_tenant" };
  if (input.currentVersion !== undefined && payload.v !== input.currentVersion) {
    return { ok: false, reason: "revoked" };
  }
  return { ok: true, payload };
}

export type OAuthPurpose = "email" | "calendar";

export interface OAuthStatePayload {
  tenantId: string;
  provider: string;
  purpose: OAuthPurpose;
  exp: number;
  nonce: string;
  v: number;
  codeVerifier?: string;
  returnToken?: string;
}

export function signOAuthState(input: {
  secret: string;
  tenantId: string;
  provider: string;
  purpose: OAuthPurpose;
  version: number;
  expirySeconds?: number;
  now?: number;
  codeVerifier?: string;
  returnToken?: string;
}): { state: string; payload: OAuthStatePayload } {
  const now = input.now ?? Date.now();
  const payload: OAuthStatePayload = {
    tenantId: input.tenantId,
    provider: input.provider,
    purpose: input.purpose,
    exp: now + (input.expirySeconds ?? 600) * 1000,
    nonce: randomBytes(16).toString("base64url"),
    v: input.version,
    ...(input.codeVerifier ? { codeVerifier: input.codeVerifier } : {}),
    ...(input.returnToken ? { returnToken: input.returnToken } : {}),
  };
  const encoded = base64url(JSON.stringify(payload));
  return { state: `${encoded}.${sign(input.secret, encoded)}`, payload };
}

export function verifyOAuthState(
  state: string,
  input: { secret: string; now?: number; expectedTenantId?: string; currentVersion?: number },
): VerifyResult<OAuthStatePayload> {
  const decoded = decodePayload<OAuthStatePayload>(state, input.secret);
  if (!decoded.ok) return decoded;
  const payload = decoded.payload;
  if (typeof payload.exp !== "number" || payload.exp <= (input.now ?? Date.now())) return { ok: false, reason: "expired" };
  if (input.expectedTenantId && payload.tenantId !== input.expectedTenantId) return { ok: false, reason: "wrong_tenant" };
  if (input.currentVersion !== undefined && payload.v !== input.currentVersion) return { ok: false, reason: "revoked" };
  if (payload.purpose !== "email" && payload.purpose !== "calendar") return { ok: false, reason: "wrong_purpose" };
  return { ok: true, payload };
}

export function pageNonce(token: string, secret: string): string {
  const nonce = randomBytes(12).toString("base64url");
  const proof = createHmac("sha256", secret).update(`page:${token}:${nonce}`).digest("base64url");
  return `${nonce}.${proof}`;
}

export function verifyPageNonce(token: string, nonce: string, secret: string): boolean {
  const [value, proof] = nonce.split(".");
  if (!value || !proof) return false;
  const expected = createHmac("sha256", secret).update(`page:${token}:${value}`).digest("base64url");
  return safeEqual(expected, proof);
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export interface OAuthProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
}

export function googleOAuthConfig(input: { purpose: OAuthPurpose }): OAuthProviderConfig {
  return {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes:
      input.purpose === "calendar"
        ? ["openid", "email", "https://www.googleapis.com/auth/calendar.freebusy", "https://www.googleapis.com/auth/calendar.events"]
        : ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"],
  };
}

export function microsoftOAuthConfig(input: { purpose: OAuthPurpose; authorityTenant?: string }): OAuthProviderConfig {
  const authority = input.authorityTenant ?? "common";
  return {
    authorizeUrl: `https://login.microsoftonline.com/${authority}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${authority}/oauth2/v2.0/token`,
    scopes:
      input.purpose === "calendar"
        ? ["offline_access", "User.Read", "Calendars.ReadWrite"]
        : ["offline_access", "User.Read", "Mail.Read", "Mail.Send"],
  };
}

export function zohoOAuthConfig(input: { accountsDomain?: string }): OAuthProviderConfig {
  const domain = input.accountsDomain ?? "accounts.zoho.com";
  return {
    authorizeUrl: `https://${domain}/oauth/v2/auth`,
    tokenUrl: `https://${domain}/oauth/v2/token`,
    scopes: ["ZohoMail.accounts.READ", "ZohoMail.messages.READ", "ZohoMail.messages.CREATE"],
  };
}

export function buildAuthorizeUrl(input: {
  config: OAuthProviderConfig;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
  accessType?: string;
}): string {
  const params = new URLSearchParams();
  params.set("client_id", input.clientId);
  params.set("redirect_uri", input.redirectUri);
  params.set("response_type", "code");
  params.set("scope", input.config.scopes.join(" "));
  params.set("state", input.state);
  if (input.codeChallenge) {
    params.set("code_challenge", input.codeChallenge);
    params.set("code_challenge_method", "S256");
  }
  if (input.accessType) params.set("access_type", input.accessType);
  return `${input.config.authorizeUrl}?${params.toString()}`;
}

export interface ExchangeOAuthInput {
  provider: "google" | "microsoft" | "zoho";
  config: OAuthProviderConfig;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier?: string;
  fetchImpl?: typeof fetch;
  mock?: boolean;
}

export async function exchangeOAuthCode(input: ExchangeOAuthInput): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
}> {
  if (input.mock) {
    return {
      accessToken: `mock-access-${input.provider}`,
      refreshToken: `mock-refresh-${input.provider}`,
      expiresAt: Date.now() + 60 * 60 * 1000,
      scope: input.config.scopes.join(" "),
    };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  if (input.codeVerifier) body.set("code_verifier", input.codeVerifier);
  const response = await fetchImpl(input.config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error(`oauth token exchange failed: ${response.status}`);
  const json = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!json.access_token) throw new Error(json.error ?? "oauth token exchange returned no access token");
  return {
    accessToken: json.access_token,
    ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}),
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    scope: json.scope,
  };
}

export async function refreshOAuthToken(input: {
  provider: "google" | "microsoft" | "zoho";
  config: OAuthProviderConfig;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl?: typeof fetch;
  mock?: boolean;
}): Promise<{ accessToken: string; refreshToken?: string; expiresAt: number; scope?: string }> {
  if (input.mock) {
    return {
      accessToken: `mock-access-${input.provider}`,
      refreshToken: input.refreshToken,
      expiresAt: Date.now() + 60 * 60 * 1000,
      scope: input.config.scopes.join(" "),
    };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  const response = await fetchImpl(input.config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error(`oauth token refresh failed: ${response.status}`);
  const json = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!json.access_token) throw new Error(json.error ?? "oauth token refresh returned no access token");
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? input.refreshToken,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
    scope: json.scope,
  };
}

export async function fetchOAuthAccountEmail(input: {
  provider: "google" | "microsoft" | "zoho";
  accessToken: string;
  fetchImpl?: typeof fetch;
  mock?: boolean;
}): Promise<string> {
  if (input.mock) {
    const domain = input.provider === "zoho" ? "zohomail.example" : "owner.example";
    return `owner@${domain}`;
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  if (input.provider === "google") {
    const response = await fetchImpl("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { authorization: `Bearer ${input.accessToken}` },
    });
    if (!response.ok) throw new Error(`google userinfo failed: ${response.status}`);
    const json = (await response.json()) as { email?: string };
    return json.email ?? "";
  }
  if (input.provider === "microsoft") {
    const response = await fetchImpl("https://graph.microsoft.com/v1.0/me", {
      headers: { authorization: `Bearer ${input.accessToken}` },
    });
    if (!response.ok) throw new Error(`graph me failed: ${response.status}`);
    const json = (await response.json()) as { mail?: string; userPrincipalName?: string };
    return json.mail ?? json.userPrincipalName ?? "";
  }
  const response = await fetchImpl("https://mail.zoho.com/api/accounts", {
    headers: { authorization: `Zoho-oauthtoken ${input.accessToken}` },
  });
  if (!response.ok) throw new Error(`zoho accounts failed: ${response.status}`);
  const json = (await response.json()) as { data?: Array<{ primaryEmailAddress?: string; mailboxAddress?: string }> };
  return json.data?.[0]?.primaryEmailAddress ?? json.data?.[0]?.mailboxAddress ?? "";
}

export async function revokeOAuthToken(input: {
  provider: "google" | "microsoft" | "zoho";
  token: string;
  accountsDomain?: string;
  fetchImpl?: typeof fetch;
  mock?: boolean;
}): Promise<void> {
  if (input.mock) return;
  if (input.provider === "microsoft") return;
  const fetchImpl = input.fetchImpl ?? fetch;
  if (input.provider === "google") {
    await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(input.token)}`, { method: "POST" }).catch(() => undefined);
    return;
  }
  const domain = input.accountsDomain ?? "accounts.zoho.com";
  await fetchImpl(`https://${domain}/oauth/v2/token/revoke?token=${encodeURIComponent(input.token)}`, { method: "POST" }).catch(() => undefined);
}
