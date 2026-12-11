import test, { after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { jobs } from "@tj/db";
import { closeTestDb } from "@tj/db/testing";
import { enqueue } from "@tj/queue";
import { setupServerTest } from "./helpers.js";
import { handleSendSms } from "../engine/send.js";

after(async () => {
  await closeTestDb();
});

async function jobFor(db: Awaited<ReturnType<typeof setupServerTest>>["db"], id: number) {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  if (!job) throw new Error("job missing");
  return job;
}

test("lead-facing sends are deferred until quiet hours end", async () => {
  const now = new Date("2026-12-10T02:00:00.000Z");
  const { db, deps, transport, tenant } = await setupServerTest(() => now);
  const fixture = await tenant({
    configOverrides: { quietHours: { start: "21:00", end: "08:00", allowLeadInitiated: true } },
  });

  const queued = await enqueue(db, {
    type: "send_sms",
    tenantId: fixture.tenant.id,
    payload: {
      to: "+16175550123",
      body: "A non lead initiated follow up",
      kind: "lead",
      leadInitiated: false,
      recordMessage: false,
    },
  });
  assert.ok(queued.id);
  const result = await handleSendSms(deps, await jobFor(db, queued.id ?? 0));

  const rescheduleAt = result && typeof result === "object" ? result.rescheduleAt : undefined;
  assert.equal(transport.sent.length, 0);
  assert.ok(rescheduleAt);
  assert.equal(rescheduleAt?.toISOString(), "2026-12-10T13:00:00.000Z");
});

test("lead-initiated replies are allowed during quiet hours", async () => {
  const now = new Date("2026-12-10T02:00:00.000Z");
  const { db, deps, transport, tenant } = await setupServerTest(() => now);
  const fixture = await tenant({
    configOverrides: { quietHours: { start: "21:00", end: "08:00", allowLeadInitiated: true } },
  });

  const queued = await enqueue(db, {
    type: "send_sms",
    tenantId: fixture.tenant.id,
    payload: {
      to: "+16175550123",
      body: "Thanks for texting. How can we help?",
      kind: "lead",
      leadInitiated: true,
      recordMessage: false,
    },
  });
  const result = await handleSendSms(deps, await jobFor(db, queued.id ?? 0));
  assert.equal(result, undefined);
  assert.equal(transport.sent.length, 1);
});

test("the lead-initiated exception can be disabled in config", async () => {
  const now = new Date("2026-12-10T02:00:00.000Z");
  const { db, deps, transport, tenant } = await setupServerTest(() => now);
  const fixture = await tenant();
  await fixture.repo.setConfig({
    ...fixture.config,
    quietHours: { start: "21:00", end: "08:00", allowLeadInitiated: false },
  });

  const queued = await enqueue(db, {
    type: "send_sms",
    tenantId: fixture.tenant.id,
    payload: {
      to: "+16175550123",
      body: "Should wait until morning",
      kind: "lead",
      leadInitiated: true,
      recordMessage: false,
    },
  });
  const result = await handleSendSms(deps, await jobFor(db, queued.id ?? 0));
  const rescheduleAt = result && typeof result === "object" ? result.rescheduleAt : undefined;
  assert.equal(transport.sent.length, 0);
  assert.ok(rescheduleAt);
});

test("owner alerts are never delayed by quiet hours", async () => {
  const now = new Date("2026-12-10T02:00:00.000Z");
  const { db, deps, transport, tenant } = await setupServerTest(() => now);
  const fixture = await tenant();
  const ownerPhone = fixture.tenant.ownerMobiles[0] ?? "+16175550191";

  const queued = await enqueue(db, {
    type: "send_sms",
    tenantId: fixture.tenant.id,
    payload: {
      to: ownerPhone,
      body: "[Lead] New lead captured",
      kind: "owner",
      leadInitiated: false,
      recordMessage: false,
    },
  });
  await handleSendSms(deps, await jobFor(db, queued.id ?? 0));
  assert.equal(transport.sent.length, 1);
  assert.equal(transport.sent[0]?.to, ownerPhone);
});
