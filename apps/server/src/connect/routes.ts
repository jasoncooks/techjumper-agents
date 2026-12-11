import express, { type Request, type Response, type Router } from "express";
import {
  buildAuthorizeUrl,
  createPkcePair,
  encryptSecret,
  exchangeOAuthCode,
  fetchOAuthAccountEmail,
  googleOAuthConfig,
  microsoftOAuthConfig,
  pageNonce,
  revokeOAuthToken,
  signOAuthState,
  verifyOAuthState,
  verifyPageNonce,
  zohoOAuthConfig,
  type OAuthPurpose,
  type OAuthProviderConfig,
} from "@tj/connectors";
import { tenantRepo, type TenantRow } from "@tj/db";
import type { Env } from "../env.js";
import type { ServerDeps } from "../engine/types.js";
import { ensureForwardingConnection } from "../instant-reply/email-ingest.js";
import { connectSecret, resolveConnectToken } from "./tokens.js";

const PROVIDER_LABELS: Record<string, string> = {
  gmail: "Gmail / Google Workspace",
  outlook: "Outlook / Microsoft 365",
  yahoo: "Yahoo Mail",
  aol: "AOL Mail",
  zoho: "Zoho Mail",
  icloud: "iCloud Mail",
  forwarding: "Forwarding address",
  google: "Google Calendar",
  calendly: "Calendly",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function flatPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light; }
body { margin: 0; background: #f9fafb; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; line-height: 1.5; }
main { max-width: 720px; margin: 0 auto; padding: 24px 16px 48px; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 18px; margin: 14px 0; }
h1 { font-size: 22px; margin: 0 0 6px; }
h2 { font-size: 16px; margin: 0 0 8px; }
p { margin: 8px 0; }
.muted { color: #64748b; font-size: 14px; }
.status { display: inline-block; border: 1px solid #e5e7eb; border-radius: 999px; padding: 2px 8px; font-size: 12px; background: #f8fafc; }
.status.connected { border-color: #c7d2fe; background: #eef2ff; color: #3730a3; }
button, .button { display: inline-block; border: 1px solid #4f46e5; background: #4f46e5; color: #fff; border-radius: 6px; padding: 9px 14px; font-size: 14px; cursor: pointer; text-decoration: none; }
button.secondary { background: #fff; color: #334155; border-color: #cbd5e1; }
input { width: 100%; box-sizing: border-box; border: 1px solid #cbd5e1; border-radius: 6px; padding: 9px 10px; margin: 4px 0 10px; font-size: 14px; }
label { font-size: 13px; color: #334155; }
.row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.notice { border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3; border-radius: 8px; padding: 10px 12px; margin: 14px 0; }
.grid { display: grid; gap: 10px; }
code { background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 4px; padding: 2px 5px; word-break: break-all; }
hr { border: 0; border-top: 1px solid #e5e7eb; margin: 16px 0; }
</style>
</head>
<body>
<main>${body}</main>
</body>
</html>`;
}

function friendlyError(reason: string): string {
  const message =
    reason === "expired"
      ? "This link expired. Text us for a new one."
      : "This link is not valid. Text us for a new one.";
  return flatPage("Connect link", `<div class="card"><h1>${escapeHtml(message)}</h1><p class="muted">Ask the business owner to send a fresh connect link.</p></div>`);
}

function connectionStatus(rows: Array<{ provider: string; status: string; accountEmail: string | null; lastSyncAt: Date | null }>, provider: string): string {
  const row = rows.find((candidate) => candidate.provider === provider && candidate.status === "connected");
  if (!row) return "";
  const account = row.accountEmail ? ` as ${escapeHtml(row.accountEmail)}` : "";
  const sync = row.lastSyncAt ? `, last sync ${escapeHtml(row.lastSyncAt.toLocaleString("en-US"))}` : "";
  return `<p class="muted"><span class="status connected">Connected${account}</span>${sync}</p>`;
}

function disconnectForm(token: string, nonce: string, kind: "email" | "calendar", provider: string): string {
  return `<form method="post" action="/connect/${escapeHtml(token)}/disconnect/${kind}/${escapeHtml(provider)}" style="margin-top:8px">
  <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
  <button class="secondary" type="submit">Disconnect</button>
</form>`;
}

function oauthButton(token: string, provider: string, purpose: OAuthPurpose, label: string): string {
  return `<p><a class="button" href="/connect/${escapeHtml(token)}/oauth/${escapeHtml(provider)}/start?purpose=${purpose}">${escapeHtml(label)}</a></p>`;
}

function renderConnectPage(input: {
  tenant: TenantRow;
  token: string;
  nonce: string;
  notice?: string;
  forwardingAddress: string;
  emailRows: Awaited<ReturnType<ReturnType<typeof tenantRepo>["listEmailConnections"]>>;
  calendarRows: Awaited<ReturnType<ReturnType<typeof tenantRepo>["listCalendarConnections"]>>;
}): string {
  const { tenant, token, nonce, notice, forwardingAddress, emailRows, calendarRows } = input;
  const body = `
<h1>Connect ${escapeHtml(tenant.businessName)}</h1>
<p class="muted">Choose how leads reach us. It takes about two minutes.</p>
${notice ? `<div class="notice">${escapeHtml(notice)}</div>` : ""}

<div class="card">
  <h2>Forward your leads (works with any email)</h2>
  <p>Send website form notifications or forward inquiry emails to this private address:</p>
  <p><code id="forwarding-address">${escapeHtml(forwardingAddress)}</code></p>
  <p><button class="secondary" type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('forwarding-address').textContent)">Copy address</button></p>
  <p class="muted">Set your website form to send notifications here, or create an auto-forward rule in Gmail or Outlook for inquiries.</p>
  ${connectionStatus(emailRows, "forwarding")}
</div>

<div class="card">
  <h2>Or connect your inbox</h2>
  <div class="grid">
    <div>
      <h3>${escapeHtml(PROVIDER_LABELS.gmail ?? "Gmail")}</h3>
      ${connectionStatus(emailRows, "gmail") || oauthButton(token, "google", "email", "Connect Gmail")}
      ${emailRows.some((row) => row.provider === "gmail" && row.status === "connected") ? disconnectForm(token, nonce, "email", "gmail") : ""}
    </div>
    <hr>
    <div>
      <h3>${escapeHtml(PROVIDER_LABELS.outlook ?? "Outlook")}</h3>
      <p class="muted">Includes GoDaddy Microsoft 365 email.</p>
      ${connectionStatus(emailRows, "outlook") || oauthButton(token, "microsoft", "email", "Connect Outlook")}
      ${emailRows.some((row) => row.provider === "outlook" && row.status === "connected") ? disconnectForm(token, nonce, "email", "outlook") : ""}
    </div>
    <hr>
    <div>
      <h3>Yahoo / AOL</h3>
      <p class="muted">Use an app password, not your normal password. Yahoo: <a href="https://help.yahoo.com/kb/SLN15241.html" target="_blank" rel="noreferrer">create an app password</a>. AOL: <a href="https://help.aol.com/articles/how-do-i-use-app-passwords" target="_blank" rel="noreferrer">create an app password</a>.</p>
      ${connectionStatus(emailRows, "yahoo")}
      ${connectionStatus(emailRows, "aol")}
      <form method="post" action="/connect/${escapeHtml(token)}/imap/yahoo">
        <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
        <label>Yahoo email</label><input name="email" type="email" autocomplete="username" required>
        <label>App password</label><input name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Connect Yahoo</button>
      </form>
      <form method="post" action="/connect/${escapeHtml(token)}/imap/aol">
        <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
        <label>AOL email</label><input name="email" type="email" autocomplete="username" required>
        <label>App password</label><input name="password" type="password" autocomplete="current-password" required>
        <button class="secondary" type="submit">Connect AOL</button>
      </form>
      ${emailRows.some((row) => row.provider === "yahoo" && row.status === "connected") ? disconnectForm(token, nonce, "email", "yahoo") : ""}
      ${emailRows.some((row) => row.provider === "aol" && row.status === "connected") ? disconnectForm(token, nonce, "email", "aol") : ""}
    </div>
    <hr>
    <div>
      <h3>${escapeHtml(PROVIDER_LABELS.zoho ?? "Zoho Mail")}</h3>
      ${connectionStatus(emailRows, "zoho") || oauthButton(token, "zoho", "email", "Connect Zoho Mail")}
      ${emailRows.some((row) => row.provider === "zoho" && row.status === "connected") ? disconnectForm(token, nonce, "email", "zoho") : ""}
    </div>
    <hr>
    <div>
      <h3>iCloud Mail</h3>
      <p class="muted">Use an app-specific password. <a href="https://support.apple.com/en-us/102654" target="_blank" rel="noreferrer">Create one at Apple</a>, then paste it here.</p>
      ${connectionStatus(emailRows, "icloud")}
      <form method="post" action="/connect/${escapeHtml(token)}/imap/icloud">
        <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
        <label>iCloud email</label><input name="email" type="email" autocomplete="username" required>
        <label>App-specific password</label><input name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Connect iCloud</button>
      </form>
      ${emailRows.some((row) => row.provider === "icloud" && row.status === "connected") ? disconnectForm(token, nonce, "email", "icloud") : ""}
    </div>
  </div>
</div>

<div class="card">
  <h2>Connect your calendar</h2>
  <p class="muted">We only offer times that are actually open.</p>
  <div class="grid">
    <div>
      <h3>Google Calendar</h3>
      ${connectionStatus(calendarRows, "google") || oauthButton(token, "google", "calendar", "Connect Google Calendar")}
      ${calendarRows.some((row) => row.provider === "google" && row.status === "connected") ? disconnectForm(token, nonce, "calendar", "google") : ""}
    </div>
    <hr>
    <div>
      <h3>Outlook Calendar</h3>
      ${connectionStatus(calendarRows, "outlook") || oauthButton(token, "microsoft", "calendar", "Connect Outlook Calendar")}
      ${calendarRows.some((row) => row.provider === "outlook" && row.status === "connected") ? disconnectForm(token, nonce, "calendar", "outlook") : ""}
    </div>
    <hr>
    <div>
      <h3>Calendly</h3>
      ${connectionStatus(calendarRows, "calendly")}
      <form method="post" action="/connect/${escapeHtml(token)}/calendly">
        <input type="hidden" name="nonce" value="${escapeHtml(nonce)}">
        <label>Calendly personal access token (optional)</label><input name="token" type="password" autocomplete="off">
        <label>Or paste your booking link</label><input name="bookingLink" type="url" placeholder="https://calendly.com/your-business">
        <button type="submit">Save Calendly</button>
      </form>
      ${calendarRows.some((row) => row.provider === "calendly" && row.status === "connected") ? disconnectForm(token, nonce, "calendar", "calendly") : ""}
    </div>
  </div>
</div>

<div class="card">
  <p class="muted">We only read new inquiries and only send replies to leads. You can disconnect anytime.</p>
</div>`;
  return flatPage(`Connect ${tenant.businessName}`, body);
}

function clientFor(env: Env, provider: string, purpose: OAuthPurpose): {
  config: OAuthProviderConfig;
  clientId: string;
  clientSecret: string;
  mock: boolean;
} {
  if (provider === "google") {
    return {
      config: googleOAuthConfig({ purpose }),
      clientId: env.GOOGLE_OAUTH_CLIENT_ID ?? "",
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET ?? "",
      mock: env.CONNECTORS_MODE !== "live" || !env.GOOGLE_OAUTH_CLIENT_ID,
    };
  }
  if (provider === "microsoft") {
    return {
      config: microsoftOAuthConfig({ purpose, authorityTenant: env.MICROSOFT_OAUTH_TENANT }),
      clientId: env.MICROSOFT_OAUTH_CLIENT_ID ?? "",
      clientSecret: env.MICROSOFT_OAUTH_CLIENT_SECRET ?? "",
      mock: env.CONNECTORS_MODE !== "live" || !env.MICROSOFT_OAUTH_CLIENT_ID,
    };
  }
  return {
    config: zohoOAuthConfig({ accountsDomain: env.ZOHO_ACCOUNTS_DOMAIN }),
    clientId: env.ZOHO_OAUTH_CLIENT_ID ?? "",
    clientSecret: env.ZOHO_OAUTH_CLIENT_SECRET ?? "",
    mock: env.CONNECTORS_MODE !== "live" || !env.ZOHO_OAUTH_CLIENT_ID,
  };
}

function emailProviderFor(provider: string): "gmail" | "outlook" | "zoho" | null {
  if (provider === "google") return "gmail";
  if (provider === "microsoft") return "outlook";
  if (provider === "zoho") return "zoho";
  return null;
}

function calendarProviderFor(provider: string): "google" | "outlook" | null {
  if (provider === "google") return "google";
  if (provider === "microsoft") return "outlook";
  return null;
}

async function verifyPageAction(deps: ServerDeps, req: Request): Promise<{ token: string; tenant: TenantRow } | null> {
  const token = req.params.token ?? "";
  const resolved = await resolveConnectToken(deps.db, deps.env, token);
  if (!resolved.ok) return null;
  const nonce = typeof req.body?.nonce === "string" ? req.body.nonce : "";
  if (!verifyPageNonce(token, nonce, connectSecret(deps.env))) return null;
  return { token, tenant: resolved.tenant };
}

export function connectRouter(deps: ServerDeps): Router {
  const router = express.Router();
  router.use(express.urlencoded({ extended: false }));
  router.use(express.json({ limit: "256kb" }));

  router.get("/connect/:token", async (req, res) => {
    const token = req.params.token ?? "";
    const resolved = await resolveConnectToken(deps.db, deps.env, token);
    if (!resolved.ok) {
      res.status(400).type("html").send(friendlyError(resolved.reason));
      return;
    }
    const repo = tenantRepo(deps.db, resolved.tenant.id);
    const forwarding = await ensureForwardingConnection(repo, resolved.tenant, deps.env.INBOUND_EMAIL_DOMAIN);
    const [emailRows, calendarRows] = await Promise.all([repo.listEmailConnections(), repo.listCalendarConnections()]);
    const nonce = pageNonce(token, connectSecret(deps.env));
    const notice = typeof req.query.notice === "string" ? req.query.notice : undefined;
    res.type("html").send(
      renderConnectPage({
        tenant: resolved.tenant,
        token,
        nonce,
        ...(notice ? { notice } : {}),
        forwardingAddress: forwarding.inboundAddress ?? "",
        emailRows,
        calendarRows,
      }),
    );
  });

  router.get("/connect/:token/oauth/:provider/start", async (req, res) => {
    const token = req.params.token ?? "";
    const resolved = await resolveConnectToken(deps.db, deps.env, token);
    if (!resolved.ok) {
      res.status(400).type("html").send(friendlyError(resolved.reason));
      return;
    }
    const provider = req.params.provider ?? "";
    const purpose: OAuthPurpose = req.query.purpose === "calendar" ? "calendar" : "email";
    const allowed = purpose === "calendar" ? ["google", "microsoft"] : ["google", "microsoft", "zoho"];
    if (!allowed.includes(provider)) {
      res.status(400).type("html").send(friendlyError("provider"));
      return;
    }
    const client = clientFor(deps.env, provider, purpose);
    const pkce = provider === "google" || provider === "microsoft" ? createPkcePair() : null;
    const { state } = signOAuthState({
      secret: connectSecret(deps.env),
      tenantId: resolved.tenant.id,
      provider,
      purpose,
      version: resolved.tenant.connectLinkVersion,
      ...(pkce ? { codeVerifier: pkce.verifier } : {}),
      returnToken: token,
    });
    const redirectUri = `${deps.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/oauth/${provider}/callback`;
    if (client.mock) {
      const params = new URLSearchParams({ provider, state, redirect_uri: redirectUri, purpose });
      res.redirect(`/oauth/mock/consent?${params.toString()}`);
      return;
    }
    res.redirect(
      buildAuthorizeUrl({
        config: client.config,
        clientId: client.clientId,
        redirectUri,
        state,
        ...(pkce ? { codeChallenge: pkce.challenge } : {}),
        ...(provider === "google" ? { accessType: "offline" } : {}),
      }),
    );
  });

  router.get("/oauth/mock/consent", (req, res) => {
    const provider = typeof req.query.provider === "string" ? req.query.provider : "google";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const redirectUri = typeof req.query.redirect_uri === "string" ? req.query.redirect_uri : "";
    const body = `<div class="card">
<h1>Mock ${escapeHtml(provider)} consent</h1>
<p class="muted">This local page stands in for the provider consent screen. No real network calls are made.</p>
<form method="post" action="/oauth/mock/consent">
  <input type="hidden" name="provider" value="${escapeHtml(provider)}">
  <input type="hidden" name="state" value="${escapeHtml(state)}">
  <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}">
  <button type="submit" name="action" value="approve">Approve</button>
  <button class="secondary" type="submit" name="action" value="cancel">Cancel</button>
</form>
</div>`;
    res.type("html").send(flatPage("Mock consent", body));
  });

  router.post("/oauth/mock/consent", (req, res) => {
    const state = typeof req.body?.state === "string" ? req.body.state : "";
    const redirectUri = typeof req.body?.redirect_uri === "string" ? req.body.redirect_uri : "";
    if (!redirectUri) {
      res.status(400).type("html").send(friendlyError("state"));
      return;
    }
    const target = new URL(redirectUri);
    target.searchParams.set("state", state);
    if (req.body?.action === "approve") {
      target.searchParams.set("code", "mock_authorization_code");
    } else {
      target.searchParams.set("error", "access_denied");
    }
    res.redirect(target.toString());
  });

  router.get("/oauth/:provider/callback", async (req, res) => {
    const provider = req.params.provider ?? "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const decoded = verifyOAuthState(state, { secret: connectSecret(deps.env) });
    if (!decoded.ok) {
      res.status(400).type("html").send(friendlyError(decoded.reason));
      return;
    }
    const payload = decoded.payload;
    const repo = tenantRepo(deps.db, payload.tenantId);
    const tenant = await repo.getTenant();
    if (!tenant) {
      res.status(404).type("html").send(friendlyError("tenant_missing"));
      return;
    }
    if (payload.v !== tenant.connectLinkVersion) {
      res.status(400).type("html").send(friendlyError("revoked"));
      return;
    }
    const returnToken = payload.returnToken;
    if (req.query.error) {
      if (returnToken) {
        res.redirect(`/connect/${returnToken}?notice=${encodeURIComponent("Connection canceled.")}`);
      } else {
        res.type("html").send(flatPage("Connection canceled", `<div class="card"><h1>Connection canceled</h1></div>`));
      }
      return;
    }
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!code) {
      res.status(400).type("html").send(friendlyError("missing_code"));
      return;
    }
    const purpose = payload.purpose;
    const client = clientFor(deps.env, provider, purpose);
    const redirectUri = `${deps.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/oauth/${provider}/callback`;
    try {
      const tokens = await exchangeOAuthCode({
        provider: provider as "google" | "microsoft" | "zoho",
        config: client.config,
        clientId: client.clientId,
        clientSecret: client.clientSecret,
        code,
        redirectUri,
        ...(payload.codeVerifier ? { codeVerifier: payload.codeVerifier } : {}),
        mock: client.mock,
      });
      const accountEmail = await fetchOAuthAccountEmail({
        provider: provider as "google" | "microsoft" | "zoho",
        accessToken: tokens.accessToken,
        mock: client.mock,
      });
      const encrypted = encryptSecret(
        JSON.stringify({
          kind: "oauth",
          tokens,
          ...(provider === "zoho" ? { accountId: client.mock ? "mock-zoho-account" : "" } : {}),
        }),
      );
      if (purpose === "calendar") {
        const calendarProvider = calendarProviderFor(provider);
        if (!calendarProvider) throw new Error("unsupported calendar provider");
        await repo.upsertCalendarConnection({
          provider: calendarProvider,
          status: "connected",
          accountEmail,
          encryptedCredentials: encrypted,
          scopes: client.config.scopes,
          settings: {},
          lastSyncAt: new Date(),
        });
      } else {
        const emailProvider = emailProviderFor(provider);
        if (!emailProvider) throw new Error("unsupported email provider");
        await repo.upsertEmailConnection({
          provider: emailProvider,
          status: "connected",
          accountEmail,
          encryptedCredentials: encrypted,
          scopes: client.config.scopes,
          syncState: {},
          lastSyncAt: new Date(),
        });
      }
      const label = purpose === "calendar" ? "Calendar connected." : "Inbox connected.";
      if (returnToken) {
        res.redirect(`/connect/${returnToken}?notice=${encodeURIComponent(label)}`);
      } else {
        res.type("html").send(flatPage("Connected", `<div class="card"><h1>${escapeHtml(label)}</h1></div>`));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (returnToken) {
        res.redirect(`/connect/${returnToken}?notice=${encodeURIComponent(`Could not connect: ${message}`)}`);
      } else {
        res.status(500).type("html").send(flatPage("Connection failed", `<div class="card"><h1>Could not connect</h1><p>${escapeHtml(message)}</p></div>`));
      }
    }
  });

  router.post("/connect/:token/imap/:provider", async (req, res) => {
    const verified = await verifyPageAction(deps, req);
    if (!verified) {
      res.status(400).type("html").send(friendlyError("invalid"));
      return;
    }
    const provider = req.params.provider ?? "";
    if (!["yahoo", "aol", "icloud"].includes(provider)) {
      res.status(400).type("html").send(friendlyError("provider"));
      return;
    }
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!email || !password) {
      res.status(400).type("html").send(friendlyError("missing"));
      return;
    }
    const repo = tenantRepo(deps.db, verified.tenant.id);
    await repo.upsertEmailConnection({
      provider: provider as "yahoo" | "aol" | "icloud",
      status: "connected",
      accountEmail: email,
      encryptedCredentials: encryptSecret(JSON.stringify({ kind: "imap", username: email, password })),
      scopes: [],
      syncState: {},
      lastSyncAt: new Date(),
    });
    res.redirect(`/connect/${verified.token}?notice=${encodeURIComponent(`${PROVIDER_LABELS[provider] ?? provider} connected.`)}`);
  });

  router.post("/connect/:token/calendly", async (req, res) => {
    const verified = await verifyPageAction(deps, req);
    if (!verified) {
      res.status(400).type("html").send(friendlyError("invalid"));
      return;
    }
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const bookingLink = typeof req.body?.bookingLink === "string" ? req.body.bookingLink.trim() : "";
    if (!token && !bookingLink) {
      res.status(400).type("html").send(friendlyError("missing"));
      return;
    }
    const repo = tenantRepo(deps.db, verified.tenant.id);
    await repo.upsertCalendarConnection({
      provider: "calendly",
      status: "connected",
      accountEmail: null,
      encryptedCredentials: token ? encryptSecret(JSON.stringify({ kind: "calendly", token, bookingLink })) : null,
      scopes: [],
      settings: { ...(bookingLink ? { bookingLink } : {}) },
      lastSyncAt: new Date(),
    });
    res.redirect(`/connect/${verified.token}?notice=${encodeURIComponent("Calendly saved.")}`);
  });

  router.post("/connect/:token/disconnect/:kind/:provider", async (req, res) => {
    const verified = await verifyPageAction(deps, req);
    if (!verified) {
      res.status(400).type("html").send(friendlyError("invalid"));
      return;
    }
    const kind = req.params.kind;
    const provider = req.params.provider ?? "";
    const repo = tenantRepo(deps.db, verified.tenant.id);
    if (kind === "email") {
      const connections = await repo.listEmailConnections();
      const connection = connections.find((row) => row.provider === provider);
      if (connection) {
        if (deps.env.CONNECTORS_MODE === "live" && connection.encryptedCredentials) {
          try {
            const parsed = JSON.parse(connection.encryptedCredentials) as { tokens?: { refreshToken?: string; accessToken?: string } };
            const token = parsed.tokens?.refreshToken ?? parsed.tokens?.accessToken;
            if (token && (provider === "gmail" || provider === "zoho")) {
              await revokeOAuthToken({
                provider: provider === "gmail" ? "google" : "zoho",
                token,
                accountsDomain: deps.env.ZOHO_ACCOUNTS_DOMAIN,
              });
            }
          } catch {
            // Best effort revoke only.
          }
        }
        await repo.updateEmailConnection(connection.id, {
          status: "disconnected",
          encryptedCredentials: null,
          lastError: null,
        });
      }
    } else if (kind === "calendar") {
      const connections = await repo.listCalendarConnections();
      const connection = connections.find((row) => row.provider === provider);
      if (connection) {
        await repo.updateCalendarConnection(connection.id, {
          status: "disconnected",
          encryptedCredentials: null,
          lastError: null,
        });
      }
    }
    res.redirect(`/connect/${verified.token}?notice=${encodeURIComponent("Connection removed.")}`);
  });

  return router;
}
