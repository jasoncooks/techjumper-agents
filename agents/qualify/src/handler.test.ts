import test from "node:test";
import assert from "node:assert/strict";
import { createTenantFromTemplate, type AgentContext, type MessageView } from "@tj/core";
import { qualifyAgent } from "./index.js";
import { settingsSchema } from "./manifest.js";

function message(body: string, direction: "inbound" | "outbound" = "inbound"): MessageView {
  return {
    id: Math.random().toString(36),
    conversationId: "conv",
    direction,
    sender: direction === "inbound" ? "lead" : "agent",
    body,
    createdAt: new Date(),
  };
}

function makeContext(
  body: string,
  options: { messages?: MessageView[]; infer?: AgentContext["infer"] } = {},
): AgentContext {
  const { config } = createTenantFromTemplate("electrician", {
    businessName: "South Boston Electric",
    booking: { type: "link", url: "https://calendly.com/example-sbe" },
  });
  const messages = options.messages ?? [message("Hi, my outlet in the kitchen is sparking"), message(body)];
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
      currentAgent: "qualify",
      fields: {},
      ownerTakeover: false,
      lastMessageAt: null,
      createdAt: new Date(),
    },
    contact: {
      id: "contact-1",
      tenantId: "tenant-1",
      phone: "+16175550123",
      name: null,
      optedOut: false,
      optedOutAt: null,
      source: "sms",
      firstContactAt: new Date(),
    },
    messages,
    inbound: { body, kind: "sms", at: new Date() },
    now: new Date(),
    infer:
      options.infer ??
      (async (request) => {
        if (request.task === "extract") {
          return { text: JSON.stringify({ name: "Dana", address: "123 Dorchester St", need: "outlet sparking" }) };
        }
        return { text: "How soon do you need this handled?" };
      }),
    log: () => undefined,
  };
}

test("qualify manifest is valid and default settings pass the schema", () => {
  assert.equal(qualifyAgent.manifest.id, "qualify");
  assert.doesNotThrow(() => settingsSchema.parse(qualifyAgent.manifest.defaultSettings));
  assert.ok(qualifyAgent.prompts[qualifyAgent.currentPromptVersion]);
});

test("qualify asks for the next missing field", async () => {
  const result = await qualifyAgent.handle(makeContext("I'm Dana, 123 Dorchester St, South Boston"));
  assert.equal(result.nextAgent, "qualify");
  assert.match(result.reply ?? "", /how soon/i);
  assert.equal(result.fields?.name, "Dana");
  assert.equal(result.fields?.address, "123 Dorchester St");
});

test("qualify hands to booking when required fields are present", async () => {
  const result = await qualifyAgent.handle(
    makeContext("it's pretty urgent, today if possible", {
      messages: [
        message("Hi, my outlet in the kitchen is sparking"),
        message("I'm Dana, 123 Dorchester St, South Boston"),
        message("it's pretty urgent, today if possible"),
      ],
      infer: async (request) =>
        request.task === "extract"
          ? {
              text: JSON.stringify({
                name: "Dana",
                address: "123 Dorchester St",
                need: "outlet sparking",
                urgency: "urgent",
                preferredTime: "today",
              }),
            }
          : { text: "unused" },
    }),
  );
  assert.equal(result.nextAgent, "booking");
  assert.match(result.reply ?? "", /day and time/i);
  assert.equal(result.fields?.urgency, "urgent");
});

test("qualify hands off an emergency", async () => {
  const result = await qualifyAgent.handle(
    makeContext("I smell a gas leak", {
      infer: async () => ({ text: JSON.stringify({ need: "gas leak" }) }),
    }),
  );
  assert.equal(result.status, "handoff");
  assert.equal(result.nextAgent, null);
  assert.equal(result.ownerAlert, "lead");
});

test("qualify gives a range and never a firm price", async () => {
  const result = await qualifyAgent.handle(
    makeContext("how much does it cost for an outlet?", {
      infer: async () => ({ text: JSON.stringify({ need: "outlet repair" }) }),
    }),
  );
  assert.match(result.reply ?? "", /\$\d+-\$\d+/);
  assert.match(result.reply ?? "", /owner will confirm/i);
});
