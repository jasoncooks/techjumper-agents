import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { closeTestDb } from "@tj/db/testing";
import { createApp } from "../app.js";
import { setupServerTest } from "./helpers.js";

after(async () => {
  await closeTestDb();
});

async function withServer<T>(run: (baseUrl: string) => Promise<T>): Promise<T> {
  const { deps } = await setupServerTest();
  const server = createApp(deps).listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("Twilio SMS webhook stores the inbound message and the worker replies", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  const app = createApp(deps);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    const body = new URLSearchParams({
      To: "+16175550101",
      From: "+16175550123",
      Body: "Hi, two outlets stopped working",
      MessageSid: "SM_test_webhook_1",
    });
    const response = await fetch(`http://127.0.0.1:${address.port}/twilio/sms`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /xml/);

    const contacts = await fixture.repo.findContactByPhone("+16175550123");
    assert.ok(contacts);

    await drain();
    assert.ok(transport.sent.some((message) => message.to === "+16175550123"));

    const duplicate = await fetch(`http://127.0.0.1:${address.port}/twilio/sms`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    assert.equal(duplicate.status, 200);
    const conversations = await fixture.repo.listConversations(5);
    const messages = await fixture.repo.getMessages(conversations[0]?.id ?? "", 50);
    assert.equal(messages.filter((message) => message.twilioSid === "SM_test_webhook_1").length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("admin tenant detail includes lead, booking, and opt out counts", async () => {
  const { deps, tenant } = await setupServerTest();
  const fixture = await tenant();
  const contact = await fixture.repo.upsertContact({ phone: "+16175550222", name: "Dana" });
  await fixture.repo.updateContact(contact.id, { optedOut: true });
  const conversation = await fixture.repo.getOrCreateConversation(contact.id);
  await fixture.repo.createBooking({
    conversationId: conversation.id,
    contactId: contact.id,
    slotText: "tomorrow at 9am",
  });

  const server = createApp(deps).listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const login = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "test-password" }),
    });
    const { token } = (await login.json()) as { token: string };

    const response = await fetch(`${baseUrl}/api/admin/tenant/${fixture.tenant.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const detail = (await response.json()) as {
      tenant: { id: string };
      counts: { leadCount: number; bookingCount: number; optedOutCount: number };
    };
    assert.equal(detail.tenant.id, fixture.tenant.id);
    assert.deepEqual(detail.counts, { leadCount: 1, bookingCount: 1, optedOutCount: 1 });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("admin login and bearer auth protect the admin API", async () => {
  await withServer(async (baseUrl) => {
    const denied = await fetch(`${baseUrl}/api/admin/tenants`);
    assert.equal(denied.status, 401);

    const login = await fetch(`${baseUrl}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "test-password" }),
    });
    assert.equal(login.status, 200);
    const { token } = (await login.json()) as { token: string };
    assert.ok(token);

    const tenants = await fetch(`${baseUrl}/api/admin/tenants`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(tenants.status, 200);
    assert.ok(Array.isArray(await tenants.json()));

    const events = await fetch(`${baseUrl}/api/admin/events?level=error`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(events.status, 200);
    const payload = (await events.json()) as { events: unknown[]; jobs: unknown[] };
    assert.ok(Array.isArray(payload.events));
    assert.ok(Array.isArray(payload.jobs));
  });
});
