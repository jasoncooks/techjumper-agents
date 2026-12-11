import test, { after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { eventLogs } from "@tj/db";
import { closeTestDb } from "@tj/db/testing";
import type { ChatRequest, ModelProvider, ProviderResponse } from "@tj/inference";
import { setupServerTest } from "./helpers.js";
import { ingestInboundSms, ingestMissedCall } from "../engine/ingest.js";
import { RealisticFakeProvider } from "./realistic-fake.js";

after(async () => {
  await closeTestDb();
});

const FALLBACK = "Thanks, the owner will text you back shortly.";

function assertCleanOutbound(body: string) {
  assert.ok(body.length <= 320, `outbound body exceeds 320 characters: ${body.length}`);
  assert.doesNotMatch(body, /[\u2012\u2013\u2014\u2015]/);
  assert.doesNotMatch(body, /[\u2018\u2019\u201c\u201d\u2026]/);
  assert.doesNotMatch(body, /[\u{1f000}-\u{1faff}\u2600-\u27bf]/u);
}

test("realistic fake model still reaches a booking or safe handoff with normalized outbound texts", async () => {
  const provider = new RealisticFakeProvider();
  const { deps, transport, drain, tenant } = await setupServerTest(undefined, { providers: [provider] });
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";

  const missed = await ingestMissedCall(deps, { tenant: fixture.tenant, phone: leadPhone, callSid: "CA_realistic" });
  await drain();
  for (const body of [
    "Hi, two outlets in my kitchen stopped working",
    "I'm Dana, 123 Dorchester St, South Boston",
    "it's pretty urgent, today if possible",
    "tomorrow at 9am works",
  ]) {
    await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body });
    await drain();
  }

  assert.ok(provider.calls > 0);
  const conversation = await fixture.repo.getConversation(missed.conversation!.id);
  assert.ok(conversation);
  if (conversation.status === "booked") {
    const bookings = await fixture.repo.getBookingsByConversation(conversation.id);
    assert.equal(bookings.length, 1);
  } else {
    assert.equal(conversation.status, "handoff");
    const fallback = transport.sent.find((message) => message.to === leadPhone && message.body === FALLBACK);
    assert.ok(fallback, "handoff must include the fixed fallback text");
  }

  assert.ok(transport.sent.length > 0);
  for (const message of transport.sent) {
    assertCleanOutbound(message.body);
  }
});

class EmptyReplyProvider implements ModelProvider {
  readonly name = "empty-reply";

  async chat(request: ChatRequest): Promise<ProviderResponse> {
    const text =
      request.task === "extract"
        ? JSON.stringify({ need: "two outlets not working" })
        : "";
    return {
      text,
      model: "empty-reply-model",
      usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 },
    };
  }
}

class FailingProvider implements ModelProvider {
  readonly name = "always-failing";

  async chat(): Promise<ProviderResponse> {
    throw new Error("inference is unavailable");
  }
}

test("an unrecoverable inference failure hands off with the fixed fallback text", async () => {
  const { db, deps, transport, drain, tenant } = await setupServerTest(undefined, {
    providers: [new FailingProvider()],
  });
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";

  const missed = await ingestMissedCall(deps, { tenant: fixture.tenant, phone: leadPhone, callSid: "CA_inference_fail" });
  await drain();
  await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body: "Hi, two outlets stopped working" });
  await drain();

  const conversation = await fixture.repo.getConversation(missed.conversation!.id);
  assert.equal(conversation?.status, "handoff");
  assert.ok(transport.sent.some((message) => message.to === leadPhone && message.body === FALLBACK));

  const warnings = await db.select().from(eventLogs).where(eq(eventLogs.tenantId, fixture.tenant.id));
  assert.ok(warnings.some((row) => row.level === "warn" && row.type === "agent_inference_failed"));
});

test("an empty model reply falls back to a handoff instead of going silent", async () => {
  const { db, deps, transport, drain, tenant } = await setupServerTest(undefined, {
    providers: [new EmptyReplyProvider()],
  });
  const fixture = await tenant({ businessName: "South Boston Electric" });
  const leadPhone = "+16175550123";

  const missed = await ingestMissedCall(deps, { tenant: fixture.tenant, phone: leadPhone, callSid: "CA_empty_reply" });
  await drain();
  await ingestInboundSms(deps, { tenant: fixture.tenant, from: leadPhone, body: "Hi, two outlets stopped working" });
  await drain();

  const conversation = await fixture.repo.getConversation(missed.conversation!.id);
  assert.equal(conversation?.status, "handoff");
  assert.ok(transport.sent.some((message) => message.to === leadPhone && message.body === FALLBACK));

  const warnings = await db
    .select()
    .from(eventLogs)
    .where(eq(eventLogs.tenantId, fixture.tenant.id));
  assert.ok(warnings.some((row) => row.level === "warn" && row.type === "agent_no_reply"));
});
