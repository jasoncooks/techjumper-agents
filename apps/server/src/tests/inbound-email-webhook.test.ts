import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { closeTestDb } from "@tj/db/testing";
import { createApp } from "../app.js";
import { setupServerTest } from "./helpers.js";
import { ensureForwardingConnection } from "../instant-reply/email-ingest.js";
import { handleEmailPoll } from "../instant-reply/poll.js";

after(async () => {
  await closeTestDb();
});

async function withServer(
  deps: Awaited<ReturnType<typeof setupServerTest>>["deps"],
  run: (baseUrl: string) => Promise<void>,
) {
  const server = createApp(deps).listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const baseEmail = {
  from: "noreply@wordpress.example",
  fromName: "WordPress",
  replyTo: "dana@example.test",
  subject: "New form submission",
  text: "Name: Dana Ruiz\nPhone: (617) 555-0131\nEmail: dana@example.test\nMessage: Half the house has no power today",
  receivedAt: "2026-01-05T15:00:00.000Z",
};

test("inbound email requires the shared secret when it is set", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  deps.env.INBOUND_EMAIL_WEBHOOK_SECRET = "hook-secret";
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  await withServer(deps, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/inbound/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...baseEmail, to: forwarding.inboundAddress }),
    });
    assert.equal(denied.status, 401);

    const allowed = await fetch(`${baseUrl}/inbound/email/query-secret`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-inbound-secret": "hook-secret" },
      body: JSON.stringify({ ...baseEmail, to: forwarding.inboundAddress }),
    });
    assert.equal(allowed.status, 200);
  });
});

test("inbound email resolves the tenant by forwarding address and rejects unknown addresses", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  await withServer(deps, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/inbound/email/generic`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...baseEmail, to: forwarding.inboundAddress }),
    });
    assert.equal(response.status, 200);
    const payload = (await response.json()) as { id: string; duplicate: boolean };
    assert.equal(payload.duplicate, false);

    const unknown = await fetch(`${baseUrl}/inbound/email/generic`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...baseEmail, to: "nobody@inbound.test" }),
    });
    assert.equal(unknown.status, 404);
  });
  const rows = await fixture.repo.listInboundEmails(10);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.tenantId, fixture.tenant.id);
});

test("a forwarded email and a Gmail read of the same content are deduped", async () => {
  const { deps, drain, connectors, tenant } = await setupServerTest();
  const fixture = await tenant();
  await fixture.repo.setAgent("instant-reply", { enabled: true, settings: {} });
  const forwarding = await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");
  const gmail = await fixture.repo.upsertEmailConnection({
    provider: "gmail",
    status: "connected",
    accountEmail: "owner@business.test",
    scopes: [],
    syncState: {},
  });
  await withServer(deps, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/inbound/email/postmark`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        To: `Leads <${forwarding.inboundAddress}>`,
        From: baseEmail.from,
        FromName: baseEmail.fromName,
        ReplyTo: baseEmail.replyTo,
        Subject: baseEmail.subject,
        TextBody: baseEmail.text,
        MessageID: "postmark-dedupe-1",
        Date: baseEmail.receivedAt,
        Headers: [{ Name: "Reply-To", Value: baseEmail.replyTo }],
      }),
    });
    assert.equal(response.status, 200);
  });
  await drain();

  connectors.seedMockEmails(gmail.id, [
    {
      externalId: "gmail-dedupe-1",
      threadId: "gmail-thread-1",
      from: { email: baseEmail.from, name: baseEmail.fromName },
      replyTo: baseEmail.replyTo,
      to: ["owner@business.test"],
      subject: baseEmail.subject,
      text: baseEmail.text,
      receivedAt: new Date(baseEmail.receivedAt),
    },
  ]);
  await handleEmailPoll(deps, { tenantId: fixture.tenant.id, connectionId: gmail.id });
  await drain();

  const rows = await fixture.repo.listInboundEmails(20);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.provider, "forwarding");
});

test("an email to tenant B's forwarding address never creates data in tenant A", async () => {
  const { deps, tenant } = await setupServerTest();
  const a = await tenant({ slug: "tenant-a", number: "+16175550101", ownerMobile: "+16175550191" });
  const b = await tenant({ slug: "tenant-b", number: "+16175550102", ownerMobile: "+16175550192" });
  const forwardingA = await ensureForwardingConnection(a.repo, a.tenant, "inbound.test");
  const forwardingB = await ensureForwardingConnection(b.repo, b.tenant, "inbound.test");
  assert.notEqual(forwardingA.inboundAddress, forwardingB.inboundAddress);
  await withServer(deps, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/inbound/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...baseEmail, to: forwardingB.inboundAddress }),
    });
    assert.equal(response.status, 200);
  });
  assert.equal((await a.repo.listInboundEmails(10)).length, 0);
  assert.equal((await b.repo.listInboundEmails(10)).length, 1);
});
