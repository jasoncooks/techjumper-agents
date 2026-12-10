import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { closeTestDb, createTestTenant, getTestDb, truncateAll } from "./testing.js";
import type { Database } from "./schema.js";

let db: Database;

beforeEach(async () => {
  db = (await getTestDb()).db;
  await truncateAll(db);
});

after(async () => {
  await closeTestDb();
});

test("scoped repos cannot read or modify another tenant's data", async () => {
  const a = await createTestTenant(db, {
    slug: "tenant-a",
    businessName: "Tenant A Electric",
    number: "+16175550101",
    ownerMobile: "+16175550191",
  });
  const b = await createTestTenant(db, {
    slug: "tenant-b",
    businessName: "Tenant B Electric",
    number: "+16175550102",
    ownerMobile: "+16175550192",
  });

  const contactA = await a.repo.upsertContact({ phone: "+16175550123", source: "sms" });
  const contactB = await b.repo.upsertContact({ phone: "+16175550124", source: "sms" });
  const conversationB = await b.repo.getOrCreateConversation(contactB.id, { status: "active", currentAgent: "intake" });
  await b.repo.addMessage({
    conversationId: conversationB.id,
    direction: "inbound",
    sender: "lead",
    body: "B only message",
  });
  await b.repo.updateContact(contactB.id, { name: "B Lead" });

  assert.equal(await a.repo.getContact(contactB.id), null);
  assert.equal(await a.repo.getConversation(conversationB.id), null);
  assert.deepEqual(await a.repo.getMessages(conversationB.id), []);
  assert.equal(await a.repo.getBookingsByConversation(conversationB.id).then((rows) => rows.length), 0);

  assert.equal(await a.repo.updateContact(contactB.id, { name: "hacked" }), null);
  assert.equal(await a.repo.updateConversation(conversationB.id, { status: "handoff" }), null);
  const bContactAfter = await b.repo.getContact(contactB.id);
  const bConversationAfter = await b.repo.getConversation(conversationB.id);
  assert.equal(bContactAfter?.name, "B Lead");
  assert.equal(bConversationAfter?.status, "active");

  const aContactAfter = await a.repo.getContact(contactA.id);
  assert.equal(aContactAfter?.name, null);
  assert.equal(await a.repo.countContacts(), 1);
  assert.equal(await b.repo.countContacts(), 1);
});

test("the same phone can exist in two tenants without leaking fields", async () => {
  const a = await createTestTenant(db, { slug: "tenant-a", number: "+16175550101", ownerMobile: "+16175550191" });
  const b = await createTestTenant(db, { slug: "tenant-b", number: "+16175550102", ownerMobile: "+16175550192" });
  const phone = "+16175550123";

  const contactA = await a.repo.upsertContact({ phone, name: "Alice" });
  const contactB = await b.repo.upsertContact({ phone, name: "Bob" });
  assert.notEqual(contactA.id, contactB.id);

  const conversationA = await a.repo.getOrCreateConversation(contactA.id, { status: "active" });
  const conversationB = await b.repo.getOrCreateConversation(contactB.id, { status: "active" });
  await a.repo.addMessage({ conversationId: conversationA.id, direction: "inbound", sender: "lead", body: "A message" });
  await b.repo.addMessage({ conversationId: conversationB.id, direction: "inbound", sender: "lead", body: "B message" });

  const messagesA = await a.repo.getMessages(conversationA.id);
  const messagesB = await b.repo.getMessages(conversationB.id);
  assert.deepEqual(messagesA.map((message) => message.body), ["A message"]);
  assert.deepEqual(messagesB.map((message) => message.body), ["B message"]);
});
