import test, { after } from "node:test";
import assert from "node:assert/strict";
import { desc, eq } from "drizzle-orm";
import { auditLog, pendingOwnerChanges } from "@tj/db";
import { closeTestDb } from "@tj/db/testing";
import { nextWeekdayDate } from "@tj/core";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms } from "../engine/ingest.js";

after(async () => {
  await closeTestDb();
});

async function latestPending(db: Awaited<ReturnType<typeof setupServerTest>>["db"], tenantId: string) {
  const [row] = await db
    .select()
    .from(pendingOwnerChanges)
    .where(eq(pendingOwnerChanges.tenantId, tenantId))
    .orderBy(desc(pendingOwnerChanges.createdAt))
    .limit(1);
  return row ?? null;
}

test("owner takeover stops agent replies and relays lead texts, resume restores the bot", async () => {
  const { deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  const leadPhone = "+16175550123";
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body: "Hi, my outlet is sparking" });
  await drain();
  const [conversation] = await fixture.repo.listActiveConversations(5);
  assert.ok(conversation);

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "take over" });
  await drain();
  const takeover = await fixture.repo.getConversation(conversation.id);
  assert.equal(takeover?.ownerTakeover, true);
  assert.ok(
    transport.sent.some(
      (message) => message.to === ownerPhone && message.body.includes("You are handling the conversation"),
    ),
  );

  const leadSendCount = transport.sent.filter((message) => message.to === leadPhone).length;
  await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body: "Can you come today?" });
  await drain();
  assert.equal(transport.sent.filter((message) => message.to === leadPhone).length, leadSendCount);
  assert.ok(
    transport.sent.some(
      (message) => message.to === ownerPhone && message.body.includes(`[Lead ${leadPhone}]: Can you come today?`),
    ),
  );

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "resume" });
  await drain();
  const resumed = await fixture.repo.getConversation(conversation.id);
  assert.equal(resumed?.ownerTakeover, false);
});

test("closed Friday becomes a pending change, YES applies and audits it, undo reverts it", async () => {
  const { db, deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant();
  const leadPhone = "+16175550123";
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body: "Hi, my outlet is sparking" });
  await drain();

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "closed Friday" });
  await drain();
  const pending = await latestPending(db, fixture.tenant.id);
  assert.equal(pending?.status, "pending");
  assert.match(pending?.summary ?? "", /closed Friday/i);
  assert.ok(
    transport.sent.some(
      (message) => message.to === ownerPhone && message.body.includes("Reply YES to confirm or NO to cancel"),
    ),
  );

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "YES" });
  await drain();
  const applied = await latestPending(db, fixture.tenant.id);
  assert.equal(applied?.status, "applied");
  const config = await fixture.repo.getConfig();
  const expectedDate = nextWeekdayDate(new Date(), fixture.tenant.timezone, "fri");
  assert.deepEqual(config?.config.closedDates, [expectedDate]);
  assert.equal(config?.version, 2);

  const audits = await db
    .select()
    .from(auditLog)
    .where(eq(auditLog.tenantId, fixture.tenant.id))
    .orderBy(desc(auditLog.createdAt));
  assert.ok(audits.some((row) => row.actor === "owner_sms" && row.action === "config.update"));

  await ingestInboundSms(deps, { tenant: fixture.tenant, from: ownerPhone, body: "undo" });
  await drain();
  const reverted = await fixture.repo.getConfig();
  assert.deepEqual(reverted?.config.closedDates, []);
  const afterUndo = await db
    .select()
    .from(auditLog)
    .where(eq(auditLog.tenantId, fixture.tenant.id))
    .orderBy(desc(auditLog.createdAt));
  assert.ok(afterUndo.some((row) => row.action === "config.undo"));
});
