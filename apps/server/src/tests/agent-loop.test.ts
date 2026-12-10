import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { closeTestDb } from "@tj/db/testing";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms, ingestMissedCall } from "../engine/ingest.js";
import { createApp } from "../app.js";

after(async () => {
  await closeTestDb();
});

test("missed call runs intake, qualify, and booking to a booked conversation with owner alerts", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  const missed = await ingestMissedCall(deps, { tenant: fixture.tenant, phone: leadPhone, callSid: "CA_test_1" });
  await drain();

  const opening = transport.sent.find((message) => message.to === leadPhone);
  assert.ok(opening);
  assert.match(opening?.body ?? "", /South Boston Electric/);
  assert.match(opening?.body ?? "", /automated assistant/i);
  assert.match(opening?.body ?? "", /Reply STOP to opt out/);

  for (const body of [
    "Hi, two outlets in my kitchen stopped working",
    "I'm Dana, 123 Dorchester St, South Boston",
    "it's pretty urgent, today if possible",
    "tomorrow at 9am works",
  ]) {
    await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body });
    await drain();
  }

  const conversation = await fixture.repo.getConversation(missed.conversation!.id);
  assert.equal(conversation?.status, "booked");
  assert.equal(conversation?.currentAgent, null);
  assert.equal(conversation?.fields.name, "Dana");
  assert.equal(conversation?.fields.address, "123 Dorchester St");
  assert.equal(conversation?.fields.urgency, "urgent");

  const bookings = await fixture.repo.getBookingsByConversation(missed.conversation!.id);
  assert.equal(bookings.length, 1);
  assert.equal(bookings[0]?.status, "pending");
  assert.match(bookings[0]?.slotText ?? "", /tomorrow at 9am/i);
  assert.equal(bookings[0]?.bookingLink, "https://calendly.com/example-test");

  const ownerAlerts = transport.sent.filter((message) => message.to === ownerPhone);
  assert.ok(ownerAlerts.some((message) => message.body.includes("[Lead")));
  assert.ok(ownerAlerts.some((message) => message.body.includes("[Booking]")));

  const finalLeadMessage = transport.sent.filter((message) => message.to === leadPhone).at(-1);
  assert.match(finalLeadMessage?.body ?? "", /booked for tomorrow at 9am/i);
});

test("inbound SMS to tenant B never touches tenant A", async () => {
  const { deps, drain, tenant } = await setupServerTest();
  const a = await tenant({ slug: "tenant-a", businessName: "Tenant A", number: "+16175550101", ownerMobile: "+16175550191" });
  const b = await tenant({ slug: "tenant-b", businessName: "Tenant B", number: "+16175550102", ownerMobile: "+16175550192" });

  const app = createApp(deps);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  const address = server.address() as AddressInfo;
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/twilio/sms`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        To: "+16175550102",
        From: "+16175550124",
        Body: "Hi, my sink is leaking",
        MessageSid: "SM_tenant_b_only",
      }),
    });
    assert.equal(response.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await drain();

  assert.equal(await a.repo.countContacts(), 0);
  const conversationsA = await a.repo.listConversations(10);
  assert.equal(conversationsA.length, 0);
  assert.equal(await b.repo.countContacts(), 1);
  const conversationsB = await b.repo.listConversations(10);
  assert.equal(conversationsB.length, 1);
  const messagesB = await b.repo.getMessages(conversationsB[0]?.id ?? "", 20);
  assert.ok(messagesB.some((message) => message.body.includes("sink is leaking")));
});
