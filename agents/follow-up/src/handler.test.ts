import test from "node:test";
import assert from "node:assert/strict";
import { createTenantFromTemplate } from "@tj/core";
import { followUpAgent } from "./index.js";
import { settingsSchema } from "./manifest.js";

test("follow-up stub loads and validates settings", async () => {
  assert.equal(followUpAgent.manifest.stub, true);
  assert.equal(followUpAgent.manifest.id, "follow-up");
  assert.doesNotThrow(() => settingsSchema.parse(followUpAgent.manifest.defaultSettings));
  assert.doesNotThrow(() => settingsSchema.parse({ delayHours: 24, maxTouches: 2 }));
  const { config } = createTenantFromTemplate("electrician", { businessName: "Test", booking: { type: "link", url: "https://example.com" } });
  const result = await followUpAgent.handle({
    tenant: {
      id: "t",
      slug: "t",
      businessName: config.businessName,
      niche: config.niche,
      timezone: config.timezone,
      status: "live",
      ownerMobiles: [],
    },
    config,
    settings: {},
    conversation: {
      id: "c",
      tenantId: "t",
      contactId: "x",
      status: "active",
      currentAgent: "follow-up",
      fields: {},
      ownerTakeover: false,
      lastMessageAt: null,
      createdAt: new Date(),
    },
    contact: {
      id: "x",
      tenantId: "t",
      phone: "+16175550123",
      name: null,
      optedOut: false,
      optedOutAt: null,
      source: "sms",
      firstContactAt: new Date(),
    },
    messages: [],
    inbound: { body: "", kind: "sms", at: new Date() },
    now: new Date(),
    infer: async () => ({ text: "" }),
    log: () => undefined,
  });
  assert.equal(result.reply, null);
});
