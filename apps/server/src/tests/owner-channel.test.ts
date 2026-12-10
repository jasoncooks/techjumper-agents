import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { closeTestDb } from "@tj/db/testing";
import { createApp } from "../app.js";
import { ingestInboundSms } from "../engine/ingest.js";
import { setupServerTest } from "./helpers.js";

after(async () => {
  await closeTestDb();
});

test("owner texts stay out of lead contacts and conversations", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  const ingested = await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "closed Friday" });

  assert.equal(ingested.contact, null);
  assert.equal(ingested.conversation, null);
  assert.equal(await fixture.repo.findContactByPhone(ownerPhone), null);
  assert.equal(await fixture.repo.countContacts(), 0);
  assert.equal((await fixture.repo.listConversations(10)).length, 0);
  assert.equal((await fixture.repo.listActiveConversations(10)).length, 0);

  await drain();

  assert.equal(await fixture.repo.findContactByPhone(ownerPhone), null);
  assert.equal(await fixture.repo.countContacts(), 0);
  assert.equal((await fixture.repo.listConversations(10)).length, 0);
  assert.equal(transport.sent.filter((message) => message.to === ownerPhone).length, 1);

  const ownerMessages = await fixture.repo.getOwnerMessages();
  assert.ok(ownerMessages.some((message) => message.direction === "inbound" && message.body === "closed Friday"));
  assert.ok(
    ownerMessages.some(
      (message) =>
        message.direction === "outbound" && message.body.includes("Reply YES to confirm or NO to cancel"),
    ),
  );
});

test("owner alerts and commands are visible through the admin owner channel API", async () => {
  const { deps, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";
  const app = createApp(deps);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await ingestInboundSms(deps, {
      tenant: fixture.tenant,
      from: leadPhone,
      body: "my panel is sparking and smells like burning",
    });
    await drain();

    await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "take over" });
    await drain();

    const login = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "test-password" }),
    });
    assert.equal(login.status, 200);
    const { token } = (await login.json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };

    const ownerResponse = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/owner-messages`, { headers });
    assert.equal(ownerResponse.status, 200);
    const ownerTexts = (await ownerResponse.json()) as Array<{
      direction: string;
      sender: string;
      body: string;
    }>;
    assert.ok(ownerTexts.some((message) => message.direction === "outbound" && message.body.includes("[URGENT]")));
    assert.ok(ownerTexts.some((message) => message.direction === "inbound" && message.body === "take over"));
    assert.ok(
      ownerTexts.some(
        (message) => message.direction === "outbound" && message.body.includes("You are handling the conversation"),
      ),
    );
    assert.equal(ownerTexts.some((message) => message.body.includes(ownerPhone)), false);

    const tenantsResponse = await fetch(`${baseUrl}/api/admin/tenants`, { headers });
    assert.equal(tenantsResponse.status, 200);
    const tenants = (await tenantsResponse.json()) as Array<{ id: string; leadCount: number; optedOutCount: number }>;
    const summary = tenants.find((row) => row.id === fixture.tenant.id);
    assert.equal(summary?.leadCount, 1);
    assert.equal(summary?.optedOutCount, 0);

    const conversationsResponse = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}/conversations`, {
      headers,
    });
    assert.equal(conversationsResponse.status, 200);
    const conversations = (await conversationsResponse.json()) as Array<{ phone: string }>;
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0]?.phone, leadPhone);
    assert.equal(conversations.some((conversation) => conversation.phone === ownerPhone), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
