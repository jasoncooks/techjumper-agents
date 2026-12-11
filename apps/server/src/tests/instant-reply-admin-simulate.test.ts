import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { eventLogs } from "@tj/db";
import { closeTestDb } from "@tj/db/testing";
import { createApp } from "../app.js";
import { setupServerTest } from "./helpers.js";
import { ensureForwardingConnection } from "../instant-reply/email-ingest.js";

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

async function login(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-password" }),
  });
  assert.equal(response.status, 200);
  const payload = (await response.json()) as { token: string };
  return payload.token;
}

interface InboundSimulationBody {
  tenant: { id: string };
  sample: string;
  bucket: string | null;
  status: string;
  reason: string | null;
  conversationId: string | null;
  ownerAlerts: string[];
  leadSends: string[];
  sends: Array<{ to: string; body: string; owner: boolean }>;
}

test("admin inbound email simulator requires auth and resets only its own sample leads", async () => {
  const { deps, transport, tenant } = await setupServerTest();
  const fixture = await tenant({ slug: "instant-reply-sim" });

  await withServer(deps, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/admin/simulate/inbound-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantSlug: fixture.tenant.slug, sample: "hot" }),
    });
    assert.equal(denied.status, 401);

    const token = await login(baseUrl);
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
    const run = (input: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/admin/simulate/inbound-email`, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });

    const first = await run({ tenantSlug: fixture.tenant.slug, sample: "hot" });
    assert.equal(first.status, 200);
    const hot = (await first.json()) as InboundSimulationBody;
    assert.equal(hot.tenant.id, fixture.tenant.id);
    assert.equal(hot.sample, "hot");
    assert.equal(hot.bucket, "hot");
    assert.ok(hot.ownerAlerts.some((body) => body.includes("[Hot form lead]")));
    assert.ok(hot.leadSends.some((body) => body.includes("Reply STOP to opt out")));
    assert.ok(hot.conversationId);

    const second = await run({ tenantSlug: fixture.tenant.slug, sample: "hot" });
    assert.equal(second.status, 200);
    const hotAgain = (await second.json()) as InboundSimulationBody;
    assert.equal(hotAgain.bucket, "hot");

    const rows = await fixture.repo.listInboundEmails(100);
    const hotRows = rows.filter((row) => row.fromEmail === "wordpress@southbostonelectric.example");
    assert.equal(hotRows.length, 1);
    assert.equal(await fixture.repo.countContacts(), 1);

    const beforeJunk = transport.sent.length;
    const junk = await run({ tenantSlug: fixture.tenant.slug, sample: "junk" });
    assert.equal(junk.status, 200);
    const junkBody = (await junk.json()) as InboundSimulationBody;
    assert.equal(junkBody.bucket, "junk");
    assert.equal(junkBody.sends.length, 0);
    assert.equal(transport.sent.length, beforeJunk);
    assert.equal(junkBody.status, "ignored");

    const missingBody = await run({ tenantSlug: fixture.tenant.slug, sample: "custom" });
    assert.equal(missingBody.status, 400);

    const custom = await run({
      tenantSlug: fixture.tenant.slug,
      sample: "custom",
      from: "lead@example.test",
      subject: "Need help",
      body: "Name: Custom Lead\nPhone: (617) 555-0199\nMessage: My outlet stopped working today",
    });
    assert.equal(custom.status, 200);
    const customBody = (await custom.json()) as InboundSimulationBody;
    assert.equal(customBody.status, "processed");

    const customAgain = await run({
      tenantSlug: fixture.tenant.slug,
      sample: "custom",
      from: "lead@example.test",
      subject: "Need help",
      body: "Name: Custom Lead\nPhone: (617) 555-0199\nMessage: My outlet stopped working today",
    });
    assert.equal(customAgain.status, 200);
    const allRows = await fixture.repo.listInboundEmails(100);
    assert.equal(allRows.filter((row) => row.fromEmail === "lead@example.test").length, 1);
  });
});

test("inbound webhook auth and routing failures appear in the Errors feed events", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  deps.env.INBOUND_EMAIL_WEBHOOK_SECRET = "hook-secret";
  await ensureForwardingConnection(fixture.repo, fixture.tenant, "inbound.test");

  await withServer(deps, async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/inbound/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "nobody@inbound.test", from: "lead@example.test", subject: "Hi", text: "Hello" }),
    });
    assert.equal(denied.status, 401);

    const unrouted = await fetch(`${baseUrl}/inbound/email?secret=hook-secret`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to: "nobody@inbound.test", from: "lead@example.test", subject: "Hi", text: "Hello" }),
    });
    assert.equal(unrouted.status, 404);
  });

  const errors = await deps.db.select().from(eventLogs).where(eq(eventLogs.level, "error"));
  const types = errors.map((event) => event.type);
  assert.ok(types.includes("inbound_email_auth_failed"));
  assert.ok(types.includes("unrouted_email"));
});
