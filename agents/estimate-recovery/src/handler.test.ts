import test from "node:test";
import assert from "node:assert/strict";
import { createTenantFromTemplate } from "@tj/core";
import { estimateRecoveryAgent } from "./index.js";
import { settingsSchema } from "./manifest.js";

test("estimate recovery stub loads and validates settings", async () => {
  assert.equal(estimateRecoveryAgent.manifest.stub, true);
  assert.equal(estimateRecoveryAgent.manifest.id, "estimate-recovery");
  assert.doesNotThrow(() => settingsSchema.parse(estimateRecoveryAgent.manifest.defaultSettings));
  assert.doesNotThrow(() => settingsSchema.parse({ followUpDays: 3, discountPercent: 10 }));
  const { config } = createTenantFromTemplate("contractor", {
    businessName: "Test",
    booking: { type: "link", url: "https://example.com" },
  });
  const result = await estimateRecoveryAgent.handle({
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
      currentAgent: "estimate-recovery",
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
