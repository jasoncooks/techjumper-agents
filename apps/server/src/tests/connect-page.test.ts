import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { closeTestDb } from "@tj/db/testing";
import { pageNonce, signConnectToken } from "@tj/connectors";
import { createApp } from "../app.js";
import { setupServerTest } from "./helpers.js";
import { connectSecret, createConnectLink } from "../connect/tokens.js";

after(async () => {
  await closeTestDb();
});

async function withServer<T>(
  deps: Awaited<ReturnType<typeof setupServerTest>>["deps"],
  run: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = createApp(deps).listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function adminToken(baseUrl: string): Promise<string> {
  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  const { token } = (await login.json()) as { token: string };
  return token;
}

test("the hosted connect page renders the business name and forwarding address", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const link = createConnectLink(deps.env, fixture.tenant);
  await withServer(deps, async (baseUrl) => {
    const response = await fetch(link.url.replace(deps.env.PUBLIC_BASE_URL, baseUrl));
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /South Boston Electric/);
    assert.match(html, /Forward your leads/);
    assert.match(html, /leads-south|leads-tenant/);
    assert.match(html, /We only read new inquiries/);
  });
});

test("expired, tampered, and revoked connect links are rejected", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  const secret = connectSecret(deps.env);
  const expired = signConnectToken({
    secret,
    tenantId: fixture.tenant.id,
    version: fixture.tenant.connectLinkVersion,
    now: Date.now() - 10 * 24 * 60 * 60 * 1000,
    ttlHours: 1,
  });
  const valid = createConnectLink(deps.env, fixture.tenant);
  await withServer(deps, async (baseUrl) => {
    const expiredResponse = await fetch(`${baseUrl}/connect/${expired.token}`);
    assert.equal(expiredResponse.status, 400);
    assert.match(await expiredResponse.text(), /expired/i);

    const tampered = await fetch(`${baseUrl}/connect/${valid.url.split("/").pop()}x`);
    assert.equal(tampered.status, 400);
  });
  await fixture.repo.updateTenant({ connectLinkVersion: fixture.tenant.connectLinkVersion + 1 });
  await withServer(deps, async (baseUrl) => {
    const revoked = await fetch(valid.url.replace(deps.env.PUBLIC_BASE_URL, baseUrl));
    assert.equal(revoked.status, 400);
  });
});

test("the mock OAuth consent flow connects Gmail and returns to the connect page", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  const link = createConnectLink(deps.env, fixture.tenant);
  const token = link.url.split("/").pop() ?? "";
  await withServer(deps, async (baseUrl) => {
    const start = await fetch(`${baseUrl}/connect/${token}/oauth/google/start?purpose=email`, { redirect: "manual" });
    assert.equal(start.status, 302);
    const consentLocation = start.headers.get("location") ?? "";
    assert.match(consentLocation, /\/oauth\/mock\/consent/);
    const consentUrl = new URL(consentLocation, baseUrl);

    const consentPage = await fetch(consentUrl);
    assert.equal(consentPage.status, 200);
    assert.match(await consentPage.text(), /Mock google consent/);

    const redirectUri = consentUrl.searchParams.get("redirect_uri") ?? "";
    const state = consentUrl.searchParams.get("state") ?? "";
    const consent = await fetch(`${baseUrl}/oauth/mock/consent`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ action: "approve", state, redirect_uri: redirectUri }),
      redirect: "manual",
    });
    assert.equal(consent.status, 302);
    const callbackLocation = consent.headers.get("location") ?? "";
    assert.match(callbackLocation, /\/oauth\/google\/callback\?state=/);

    const callbackUrl = new URL(callbackLocation);
    const callback = await fetch(`${baseUrl}${callbackUrl.pathname}${callbackUrl.search}`, { redirect: "manual" });
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get("location") ?? "", new RegExp(`/connect/${token}\\?notice=`));
  });
  const connection = await fixture.repo.getEmailConnectionByProvider("gmail");
  assert.equal(connection?.status, "connected");
  assert.equal(connection?.accountEmail, "owner@owner.example");
  assert.ok(connection?.encryptedCredentials?.startsWith("v1:"));
});

test("admin connect link, connections, summary, send, and disconnect routes work", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  await withServer(deps, async (baseUrl) => {
    const token = await adminToken(baseUrl);
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

    const linkResponse = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/connect-link`, {
      method: "POST",
      headers,
    });
    assert.equal(linkResponse.status, 200);
    const link = (await linkResponse.json()) as { url: string; expiresAt: string };
    assert.match(link.url, /\/connect\//);

    const sendResponse = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/connect-link/send`, {
      method: "POST",
      headers,
    });
    assert.equal(sendResponse.status, 200);
    const sentLink = (await sendResponse.json()) as { url: string };
    await drain();
    const ownerMessage = transport.sent.find((message) => message.to === fixture.tenant.ownerMobiles[0]);
    assert.match(ownerMessage?.body ?? "", /Connect your email/);
    assert.match(ownerMessage?.body ?? "", new RegExp(sentLink.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    const connection = await fixture.repo.upsertEmailConnection({
      provider: "gmail",
      status: "connected",
      accountEmail: "owner@business.test",
      scopes: [],
    });
    const connections = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/connections`, { headers });
    assert.equal(connections.status, 200);
    const payload = (await connections.json()) as { email: Array<{ provider: string; encryptedCredentials?: string }> };
    assert.ok(payload.email.some((row) => row.provider === "gmail"));
    assert.equal(payload.email.some((row) => "encryptedCredentials" in row), false);

    const summary = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/instant-reply/summary`, { headers });
    assert.equal(summary.status, 200);
    const summaryPayload = (await summary.json()) as { line: string };
    assert.match(summaryPayload.line, /form leads/);

    const disconnect = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/connections/email/gmail/disconnect`, {
      method: "POST",
      headers,
    });
    assert.equal(disconnect.status, 200);
    const updated = await fixture.repo.getEmailConnection(connection.id);
    assert.equal(updated?.status, "disconnected");
  });
});

test("tenant A's connect token cannot disconnect tenant B's connection", async () => {
  const { deps, tenant } = await setupServerTest();
  const a = await tenant({ slug: "tenant-a", number: "+16175550101", ownerMobile: "+16175550191" });
  const b = await tenant({ slug: "tenant-b", number: "+16175550102", ownerMobile: "+16175550192" });
  const bConnection = await b.repo.upsertEmailConnection({
    provider: "gmail",
    status: "connected",
    accountEmail: "b@business.test",
    scopes: [],
  });
  const link = createConnectLink(deps.env, a.tenant);
  const token = link.url.split("/").pop() ?? "";
  const nonce = pageNonce(token, connectSecret(deps.env));
  await withServer(deps, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/connect/${token}/disconnect/email/gmail`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ nonce }),
      redirect: "manual",
    });
    assert.equal(response.status, 302);

    const admin = await adminToken(baseUrl);
    const connectionsA = await fetch(`${baseUrl}/api/admin/tenant/${a.tenant.id}/connections`, {
      headers: { authorization: `Bearer ${admin}` },
    });
    const payloadA = (await connectionsA.json()) as { email: Array<{ provider: string; accountEmail: string | null }> };
    assert.equal(payloadA.email.some((row) => row.accountEmail === "b@business.test"), false);
  });
  const stillConnected = await b.repo.getEmailConnection(bConnection.id);
  assert.equal(stillConnected?.status, "connected");
});
