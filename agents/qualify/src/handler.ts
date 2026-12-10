import {
  countCapturedLeadFields,
  detectKeywords,
  fallbackExtractLeadFields,
  leadExtractionSchema,
  mergeLeadFields,
  missingRequiredFields,
  nextQualifyingQuestion,
  pickPriceRange,
  requiredLeadFields,
  type AgentContext,
  type AgentResult,
  type LeadExtraction,
} from "@tj/core";
import { settingsSchema, type QualifySettings } from "./manifest.js";
import { extractionPrompt, v1 } from "./prompts/v1.js";

function conversationMessages(ctx: AgentContext) {
  return ctx.messages.map((message) => ({
    role: message.direction === "inbound" ? ("user" as const) : ("assistant" as const),
    content: message.body,
  }));
}

async function extractFields(ctx: AgentContext): Promise<LeadExtraction> {
  const userTexts = ctx.messages.filter((message) => message.direction === "inbound").map((message) => message.body);
  const response = await ctx.infer({
    task: "extract",
    system: extractionPrompt(ctx),
    messages: conversationMessages(ctx),
    json: true,
    maxTokens: 300,
    sessionId: ctx.conversation.id,
  });
  try {
    const parsed = JSON.parse(response.text) as unknown;
    return leadExtractionSchema.parse(parsed);
  } catch (error) {
    ctx.log("warn", "agent_extract_fallback", "extraction returned unusable JSON; fell back to local heuristics", {
      agent: "qualify",
      error: error instanceof Error ? error.message : String(error),
    });
    return fallbackExtractLeadFields(userTexts);
  }
}

function intentForField(field: string): string {
  switch (field) {
    case "need":
      return "ask_need";
    case "address":
      return "ask_address";
    case "urgency":
      return "ask_urgency";
    case "name":
      return "ask_name";
    case "preferredTime":
      return "ask_time";
    default:
      return "generic";
  }
}

async function askQuestion(ctx: AgentContext, field: string, fallbackQuestion: string): Promise<string> {
  const response = await ctx.infer({
    task: "reply",
    system: `${v1(ctx)}\nINTENT: ${intentForField(field)}\nQUESTION: ${fallbackQuestion}`,
    messages: conversationMessages(ctx),
    maxTokens: 120,
    sessionId: ctx.conversation.id,
  });
  return response.text.trim();
}

export async function handle(ctx: AgentContext): Promise<AgentResult> {
  const settings: QualifySettings = settingsSchema.parse(ctx.settings);
  const merged = await extractFields(ctx);
  let fields = mergeLeadFields(ctx.conversation.fields, merged);

  const emergency = detectKeywords(ctx.inbound.body, ctx.config.handoff.emergencyKeywords);
  if (emergency) {
    ctx.log("warn", "agent_emergency", `emergency keyword detected: ${emergency}`, { agent: "qualify" });
    return {
      fields: mergeLeadFields(fields, { ownerAlerted: true }),
      reply: "This sounds urgent. The owner is being alerted now. If anyone is in danger, call 911.",
      status: "handoff",
      nextAgent: null,
      ownerAlert: "lead",
    };
  }

  const human = detectKeywords(ctx.inbound.body, ctx.config.handoff.keywords);
  if (human) {
    ctx.log("info", "agent_handoff", `handoff keyword detected: ${human}`, { agent: "qualify" });
    return {
      fields: mergeLeadFields(fields, { ownerAlerted: true }),
      reply: "Got it. The owner will follow up with you directly.",
      status: "handoff",
      nextAgent: null,
      ownerAlert: "lead",
    };
  }

  const priceAsked = /\b(price|pricing|cost|how much|quote)\b/i.test(ctx.inbound.body);
  if (priceAsked) {
    const range = pickPriceRange(ctx.config, `${ctx.inbound.body} ${fields.need ?? ""}`);
    if (range) {
      return {
        fields,
        reply: `A typical range is ${range}. The owner will confirm the final price after a quick look.`,
        nextAgent: "qualify",
      };
    }
  }

  const required = requiredLeadFields(ctx.config);
  const missing = missingRequiredFields(fields, required);
  if (missing.length === 0) {
    const name = typeof fields.name === "string" ? fields.name : "";
    const reply = name
      ? `Thanks ${name}. What day and time works best for a visit?`
      : "Thanks. What day and time works best for a visit?";
    return {
      fields,
      reply,
      nextAgent: "booking",
      status: "active",
    };
  }

  const question = nextQualifyingQuestion(ctx.config, fields);
  const field = question?.field ?? missing[0] ?? "need";
  const fallbackQuestion = question?.prompt ?? "How can we help?";
  const reply = await askQuestion(ctx, field, fallbackQuestion);

  const captured = countCapturedLeadFields(fields, required);
  let ownerAlert: AgentResult["ownerAlert"] = null;
  if (captured >= 2 && !fields.ownerAlerted) {
    fields = { ...fields, ownerAlerted: true };
    ownerAlert = "lead";
  }

  const turns = ctx.messages.filter((message) => message.direction === "inbound").length;
  if (settings.maxTurnsBeforeHandoff && turns >= settings.maxTurnsBeforeHandoff) {
    return {
      fields: mergeLeadFields(fields, { ownerAlerted: true }),
      reply: "Thanks for the details. The owner will follow up with you shortly.",
      status: "handoff",
      nextAgent: null,
      ownerAlert: "lead",
    };
  }

  return {
    fields,
    reply,
    nextAgent: "qualify",
    status: "active",
    ownerAlert,
  };
}
