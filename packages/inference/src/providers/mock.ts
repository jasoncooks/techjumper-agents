import {
  ProviderRequestError,
  type ChatRequest,
  type ModelProvider,
  type ProviderResponse,
} from "../types.js";

export type MockFailureMode = "timeout" | "429" | "500" | "bad_json";

export interface MockProviderOptions {
  name?: string;
  failureMode?: MockFailureMode;
  failTimes?: number;
}

export class MockProvider implements ModelProvider {
  readonly name: string;
  calls = 0;
  private failureMode?: MockFailureMode;
  private remainingFailures: number;

  constructor(options: MockProviderOptions = {}) {
    this.name = options.name ?? "mock";
    this.failureMode = options.failureMode;
    this.remainingFailures = options.failTimes ?? 1;
  }

  async chat(request: ChatRequest): Promise<ProviderResponse> {
    this.calls += 1;
    if (this.failureMode && this.remainingFailures > 0) {
      this.remainingFailures -= 1;
      switch (this.failureMode) {
        case "timeout":
          throw new ProviderRequestError(`${this.name} timed out`, "timeout");
        case "429":
          throw new ProviderRequestError(`${this.name} rate limited`, "http", { status: 429, retryAfterMs: 0 });
        case "500":
          throw new ProviderRequestError(`${this.name} server error`, "http", { status: 500 });
        case "bad_json":
          return { text: "this is not json {", model: "mock-model", usage: this.usage(request, 10) };
      }
    }

    if (request.task === "extract") {
      const fields = extractLeadFieldsFromMessages(request.messages);
      return {
        text: JSON.stringify(fields),
        model: "mock-model",
        usage: this.usage(request, JSON.stringify(fields).length),
      };
    }

    if (request.task === "reply") {
      const reply = mockReply(request);
      return { text: reply, model: "mock-model", usage: this.usage(request, reply.length) };
    }

    if (request.task === "summary") {
      const text = "Lead asked for help and shared contact details.";
      return { text, model: "mock-model", usage: this.usage(request, text.length) };
    }

    const text = "Photo received.";
    return { text, model: "mock-model", usage: this.usage(request, text.length) };
  }

  private usage(request: ChatRequest, outputChars: number) {
    const inputChars = request.system.length + request.messages.reduce((sum, m) => sum + m.content.length, 0);
    return {
      inputTokens: Math.max(1, Math.ceil(inputChars / 4)),
      outputTokens: Math.max(1, Math.ceil(outputChars / 4)),
      cachedInputTokens: 0,
    };
  }
}

function systemValue(system: string, key: string): string | undefined {
  const match = system.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
  return match?.[1]?.trim();
}

export function mockReply(request: ChatRequest): string {
  const intent = systemValue(request.system, "INTENT") ?? "generic";
  const business = systemValue(request.system, "BUSINESS") ?? "our team";
  const bookingUrl = systemValue(request.system, "BOOKING_URL");
  const priceRange = systemValue(request.system, "PRICE_RANGE");
  const slot = systemValue(request.system, "SLOT_TEXT");

  switch (intent) {
    case "ask_need":
      return `How can ${business} help today?`;
    case "ask_address":
      return "What is the service address?";
    case "ask_urgency":
      return "How soon do you need this handled?";
    case "ask_name":
      return "May I have your name?";
    case "ask_time":
      return "What day and time works best for you?";
    case "booking_offer":
      return bookingUrl
        ? `You can grab a time here: ${bookingUrl}. What day and time works for you?`
        : "What day and time works for you?";
    case "confirm_booking":
      return slot ? `You are set for ${slot}. The owner will confirm shortly.` : "You are on the schedule. The owner will confirm shortly.";
    case "price_range":
      return priceRange
        ? `A typical range is ${priceRange}. The owner will confirm the final price.`
        : "The owner will confirm pricing after a quick look.";
    case "handoff":
      return "Thanks. The owner will follow up with you shortly.";
    case "acknowledge":
      return `Thanks for reaching out to ${business}. How can we help?`;
    default:
      return `Thanks for the details. ${business} will help you get scheduled.`;
  }
}

export function extractLeadFieldsFromMessages(messages: Array<{ role: string; content: string }>): Record<string, string> {
  const userMessages = messages.filter((message) => message.role === "user").map((message) => message.content.trim());
  const combined = userMessages.join("\n");
  const lower = combined.toLowerCase();
  const fields: Record<string, string> = {};

  const name = combined.match(/(?:i'm|i am|this is|my name is)\s+([A-Z][A-Za-z'-]+)/i);
  if (name?.[1]) fields.name = name[1];

  const address = combined.match(
    /\b(\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+)*?\s+(?:st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|way|court|ct|place|pl)\b\.?)/i,
  );
  if (address?.[1]) fields.address = address[1].replace(/\.$/, "");

  if (/\b(emergency|gas leak|fire|smoke|shock|bleeding|collapse)\b/.test(lower)) fields.urgency = "emergency";
  else if (/\b(urgent|asap|right away|as soon as possible)\b/.test(lower)) fields.urgency = "urgent";
  else if (/\btoday\b/.test(lower)) fields.urgency = "today";
  else if (/\bsoon\b/.test(lower)) fields.urgency = "soon";

  const dayTime = combined.match(
    /\b(tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:at|around|by)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?/i,
  );
  const bareTime = combined.match(/\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i);
  if (dayTime?.[0]) fields.preferredTime = dayTime[0];
  else if (bareTime?.[0]) fields.preferredTime = bareTime[0];

  const needSource = userMessages.find((message) => /\b(my|need|looking|want|problem|help|outlet|sparking|leak|groom|car|project|repair)\b/i.test(message));
  if (needSource) {
    const cleaned = needSource
      .replace(/^(hi|hello|hey)[,!\s]+/i, "")
      .replace(/^(i'm|i am|this is)\s+[A-Z][A-Za-z'-]+[,.\s]+/i, "")
      .replace(/[.!?]+$/, "")
      .trim();
    if (cleaned) fields.need = cleaned.slice(0, 200);
  }

  return fields;
}
