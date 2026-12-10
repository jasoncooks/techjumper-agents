import test, { after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { eventLogs, modelCalls } from "@tj/db";
import { closeTestDb } from "@tj/db/testing";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms, ingestMissedCall } from "../engine/ingest.js";

after(async () => {
  await closeTestDb();
});

test("emergency keywords hand off before any model call and text the owner the thread", async () => {
  const { db, deps, transport, drain, tenant } = await setupServerTest();
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  const missed = await ingestMissedCall(deps, { tenant: fixture.tenant, phone: leadPhone, callSid: "CA_emergency" });
  await drain();
  await ingestInboundSms(deps, {
    tenant: fixture.tenant,
    from: leadPhone,
    body: "my panel is sparking and smells like burning",
  });
  await drain();

  const conversation = await fixture.repo.getConversation(missed.conversation!.id);
  assert.equal(conversation?.status, "handoff");
  assert.equal(conversation?.currentAgent, null);
  assert.equal(conversation?.fields.urgency, "emergency");

  const leadText = transport.sent.find((message) => message.to === leadPhone && message.body.includes("electrical emergency"));
  assert.ok(leadText);
  assert.match(leadText?.body ?? "", /owner has been alerted/i);

  const ownerAlert = transport.sent.find((message) => message.to === ownerPhone && message.body.includes("[URGENT]"));
  assert.ok(ownerAlert);
  assert.match(ownerAlert?.body ?? "", /sparking/i);
  assert.match(ownerAlert?.body ?? "", /Thread:/i);
  assert.match(ownerAlert?.body ?? "", /Lead: my panel is sparking/i);

  const calls = await db.select().from(modelCalls).where(eq(modelCalls.tenantId, fixture.tenant.id));
  assert.equal(calls.length, 0);

  const events = await db.select().from(eventLogs).where(eq(eventLogs.tenantId, fixture.tenant.id));
  assert.ok(events.some((row) => row.level === "warn" && row.type === "emergency_handoff"));
});
