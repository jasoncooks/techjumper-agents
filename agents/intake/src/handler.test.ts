import test from "node:test";
import assert from "node:assert/strict";
import { createTenantFromTemplate, type AgentContext } from "@tj/core";
import { intakeAgent } from "./index.js";
import { settingsSchema } from "./manifest.js";

function makeContext(kind: "missed_call" | "sms", body = ""): AgentContext {
  const { config } = createTenantFromTemplate("electrician", {
    businessName: "South Boston Electric",
    booking: { type: "link", url: "https://calendly.com/example-sbe" },
  });
  return {
    tenant: {
      id: "00000000-0000-0000-0000-000000000001",
      slug: "south-boston-electric",
      businessName: config.businessName,
      niche: config.niche,
      timezone: config.timezone,
      status: "live",
      ownerMobiles: config.ownerMobiles,
    },
    config,
    settings: {},
    conversation: {
      id: "00000000-0000-0000-0000-000000000002",
      tenantId: "00000000-0000-0000-0000-000000000001",
      contactId: "00000000-0000-0000-0000-000000000003",
      status: "active",
      currentAgent: "intake",
      fields: {},
      ownerTakeover: false,
      lastMessageAt: null,
      createdAt: new Date(),
    },
    contact: {
      id: "00000000-0000-0000-0000-000000000003",
      tenantId: "00000000-0000-0000-0000-000000000001",
      phone: "+16175550123",
      name: null,
      optedOut: false,
      optedOutAt: null,
      source: kind === "missed_call" ? "missed_call" : "sms",
      firstContactAt: new Date(),
    },
    messages: [],
    inbound: { body, kind, at: new Date() },
    now: new Date(),
    infer: async () => ({ text: "unused" }),
    log: () => undefined,
  };
}

test("intake manifest is valid and default settings pass the schema", () => {
  assert.equal(intakeAgent.manifest.id, "intake");
  assert.match(intakeAgent.manifest.version, /^\d+\.\d+\.\d+$/);
  assert.doesNotThrow(() => settingsSchema.parse(intakeAgent.manifest.defaultSettings));
  assert.ok(intakeAgent.prompts[intakeAgent.currentPromptVersion]);
});

test("intake sends the missed-call opening text and hands to qualify", async () => {
  const result = await intakeAgent.handle(makeContext("missed_call"));
  assert.equal(result.nextAgent, "qualify");
  assert.match(result.reply ?? "", /South Boston Electric/);
  assert.match(result.reply ?? "", /automated assistant/i);
  assert.match(result.reply ?? "", /Reply STOP to opt out/);
});

test("intake acknowledges a first inbound text and hands to qualify", async () => {
  const result = await intakeAgent.handle(makeContext("sms", "Hi, do you fix outlets?"));
  assert.equal(result.nextAgent, "qualify");
  assert.match(result.reply ?? "", /Thanks for texting/);
  assert.match(result.reply ?? "", /Reply STOP to opt out/);
});
