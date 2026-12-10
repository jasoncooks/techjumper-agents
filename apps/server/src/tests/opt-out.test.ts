import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeTestDb } from "@tj/db/testing";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms } from "../engine/ingest.js";
import { enqueueSend } from "../engine/send.js";

after(async () => {
  await closeTestDb();
});

test("STOP opts out, sends one confirmation, suppresses later replies, and START resubscribes", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const phone = "+16175550123";

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: phone, body: "STOP" });
  await drain();

  let contact = await fixture.repo.findContactByPhone(phone);
  assert.equal(contact?.optedOut, true);
  assert.ok(contact?.optedOutAt);
  const afterStop = transport.sent.filter((message) => message.to === phone);
  assert.equal(afterStop.length, 1);
  assert.match(afterStop[0]?.body ?? "", /unsubscribed from South Boston Electric/i);
  assert.match(afterStop[0]?.body ?? "", /Reply START to resubscribe/);

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: phone, body: "Can you come tomorrow?" });
  await drain();
  assert.equal(transport.sent.filter((message) => message.to === phone).length, 1);

  await enqueueSend(deps, {
    tenantId: fixture.tenant.id,
    to: phone,
    body: "This must not send",
    kind: "lead",
  });
  await drain();
  assert.equal(transport.sent.filter((message) => message.to === phone).length, 1);

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: phone, body: "START" });
  await drain();
  contact = await fixture.repo.findContactByPhone(phone);
  assert.equal(contact?.optedOut, false);
  const afterStart = transport.sent.filter((message) => message.to === phone);
  assert.equal(afterStart.length, 2);
  assert.match(afterStart[1]?.body ?? "", /resubscribed to South Boston Electric/i);
});

test("HELP replies with business name, disclosure, handoff info, and opt-out instructions", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const phone = "+16175550123";

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: phone, body: "HELP" });
  await drain();

  const replies = transport.sent.filter((message) => message.to === phone);
  assert.equal(replies.length, 1);
  assert.match(replies[0]?.body ?? "", /South Boston Electric/);
  assert.match(replies[0]?.body ?? "", /automated assistant/i);
  assert.match(replies[0]?.body ?? "", /human can jump in/i);
  assert.match(replies[0]?.body ?? "", /Reply STOP to opt out/);

  const contact = await fixture.repo.findContactByPhone(phone);
  const conversations = await fixture.repo.listConversations(5);
  const messages = await fixture.repo.getMessages(conversations[0]?.id ?? "", 20);
  assert.ok(messages.length >= 1);
  assert.ok(contact);
});

test("opt-out keyword parsing handles all listed keywords case-insensitively", async () => {
  const { isOptOutKeyword, isOptInKeyword, isHelpKeyword } = await import("@tj/core");
  for (const keyword of ["STOP", "stopall", "Unsubscribe", "cancel", "END", "quit", "revoke", "opt out", " OPT-OUT. "]) {
    assert.equal(isOptOutKeyword(keyword), true, keyword);
  }
  assert.equal(isOptOutKeyword("please stop by"), false);
  assert.equal(isOptInKeyword("start"), true);
  assert.equal(isOptInKeyword("unstop"), true);
  assert.equal(isHelpKeyword("info"), true);
});
