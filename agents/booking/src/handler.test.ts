import test from "node:test";
import assert from "node:assert/strict";
import { createTenantFromTemplate, type AgentContext } from "@tj/core";
import { bookingAgent } from "./index.js";
import { settingsSchema } from "./manifest.js";

function makeContext(body: string, fields: Record<string, unknown> = {}): AgentContext {
  const { config } = createTenantFromTemplate("electrician", {
    businessName: "South Boston Electric",
    booking: { type: "link", url: "https://calendly.com/example-sbe" },
  });
  return {
    tenant: {
      id: "tenant-1",
      slug: "sbe",
      businessName: config.businessName,
      niche: config.niche,
      timezone: config.timezone,
      status: "live",
      ownerMobiles: config.ownerMobiles,
    },
    config,
    settings: {},
    conversation: {
      id: "conv",
      tenantId: "tenant-1",
      contactId: "contact-1",
      status: "active",
      currentAgent: "booking",
      fields,
      ownerTakeover: false,
      lastMessageAt: null,
      createdAt: new Date(),
    },
    contact: {
      id: "contact-1",
      tenantId: "tenant-1",
      phone: "+16175550123",
      name: "Dana",
      optedOut: false,
      optedOutAt: null,
      source: "sms",
      firstContactAt: new Date(),
    },
    messages: [],
    inbound: { body, kind: "sms", at: new Date() },
    now: new Date(),
    infer: async () => ({ text: "unused" }),
    log: () => undefined,
  };
}

test("booking manifest is valid and default settings pass the schema", () => {
  assert.equal(bookingAgent.manifest.id, "booking");
  assert.ok(bookingAgent.manifest.requiredTools.includes("booking.link"));
  assert.doesNotThrow(() => settingsSchema.parse(bookingAgent.manifest.defaultSettings));
});

test("booking offers the tenant link when no time is known", async () => {
  const result = await bookingAgent.handle(makeContext("How do I book?"));
  assert.equal(result.nextAgent, "booking");
  assert.match(result.reply ?? "", /calendly\.com\/example-sbe/);
});

test("booking records a pending booking when the lead picks a time", async () => {
  const result = await bookingAgent.handle(makeContext("tomorrow at 9am works"));
  assert.equal(result.status, "booked");
  assert.equal(result.nextAgent, null);
  assert.equal(result.ownerAlert, "booking");
  assert.equal(result.booking?.slotText, "tomorrow at 9am");
  assert.equal(result.booking?.link, "https://calendly.com/example-sbe");
  assert.match(result.reply ?? "", /booked for tomorrow at 9am/i);
});

test("booking accepts a confirmation against a known preferred time", async () => {
  const result = await bookingAgent.handle(makeContext("yes", { preferredTime: "Friday at 2pm" }));
  assert.equal(result.status, "booked");
  assert.equal(result.booking?.slotText, "Friday at 2pm");
});
