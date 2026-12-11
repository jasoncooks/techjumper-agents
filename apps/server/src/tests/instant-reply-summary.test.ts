import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeTestDb } from "@tj/db/testing";
import { renderInstantReplySummaryLine } from "@tj/core";
import { setupServerTest } from "./helpers.js";
import { countInstantReply } from "../instant-reply/summary.js";

after(async () => {
  await closeTestDb();
});

test("countInstantReply counts leads, replies, bookings, junk, hot, and median reply time", async () => {
  const { db, tenant } = await setupServerTest();
  const fixture = await tenant();
  const received = new Date("2026-01-05T12:00:00.000Z");

  const first = await fixture.repo.upsertContact({ phone: "+16175550131", email: "dana@example.test", source: "form" });
  const firstConversation = await fixture.repo.getOrCreateConversation(first.id, {
    status: "active",
    channel: "sms",
    source: "form",
    currentAgent: "instant-reply",
  });
  const firstEmail = await fixture.repo.insertInboundEmail({
    provider: "forwarding",
    externalId: "summary-1",
    contentHash: "hash-1",
    fromEmail: "dana@example.test",
    subject: "No power",
    bodyText: "No power today",
    receivedAt: received,
  });
  await fixture.repo.updateInboundEmail(firstEmail.row.id, {
    conversationId: firstConversation.id,
    bucket: "hot",
    status: "processed",
  });
  await fixture.repo.addMessage({
    conversationId: firstConversation.id,
    direction: "outbound",
    sender: "agent",
    body: "We can help",
    status: "sent",
    createdAt: new Date(received.getTime() + 38_000),
  });
  await fixture.repo.createBooking({
    conversationId: firstConversation.id,
    contactId: first.id,
    slotText: "Tue Jan 6, 9:00 AM",
    status: "confirmed",
  });

  const second = await fixture.repo.upsertContact({ phone: "+16175550132", source: "form" });
  const secondConversation = await fixture.repo.getOrCreateConversation(second.id, {
    status: "active",
    channel: "sms",
    source: "form",
    currentAgent: "instant-reply",
  });
  const secondEmail = await fixture.repo.insertInboundEmail({
    provider: "forwarding",
    externalId: "summary-2",
    contentHash: "hash-2",
    fromEmail: "lead@example.test",
    subject: "SEO",
    bodyText: "We offer SEO",
    receivedAt: received,
  });
  await fixture.repo.updateInboundEmail(secondEmail.row.id, {
    conversationId: secondConversation.id,
    bucket: "junk",
    status: "ignored",
  });

  const thirdEmail = await fixture.repo.insertInboundEmail({
    provider: "forwarding",
    externalId: "summary-3",
    contentHash: "hash-3",
    fromEmail: "quiet@example.test",
    subject: "Info",
    bodyText: "Just info",
    receivedAt: received,
  });
  await fixture.repo.updateInboundEmail(thirdEmail.row.id, { bucket: "qualified", status: "processed" });

  const counts = await countInstantReply(
    db,
    fixture.tenant.id,
    new Date("2026-01-05T00:00:00.000Z"),
    new Date("2026-01-06T00:00:00.000Z"),
  );
  assert.deepEqual(counts, {
    formLeads: 3,
    replied: 1,
    booked: 1,
    junk: 1,
    hot: 1,
    medianReplySeconds: 38,
  });
  assert.equal(
    renderInstantReplySummaryLine(counts),
    "3 form leads, 1 replied, 1 booked (median reply 38s)",
  );
});
