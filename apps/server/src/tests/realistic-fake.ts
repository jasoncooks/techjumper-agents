import type { ChatRequest, ModelProvider, ProviderResponse } from "@tj/inference";

function systemValue(system: string, key: string): string | undefined {
  const match = system.match(new RegExp(`^${key}:\\s*(.+)$`, "m"));
  return match?.[1]?.trim();
}

function response(text: string): ProviderResponse {
  return {
    text,
    model: "realistic-fake-model",
    usage: {
      inputTokens: Math.max(1, Math.ceil(text.length / 4)),
      outputTokens: Math.max(1, Math.ceil(text.length / 4)),
      cachedInputTokens: 0,
    },
  };
}

/**
 * Test-only provider that behaves like a chatty real model: replies include
 * typographic punctuation and emoji, and extract calls return JSON with the
 * wrong shapes. The engine and agent fallbacks must still move the lead to a
 * booked conversation (or a safe handoff) and normalize every outbound text.
 */
export class RealisticFakeProvider implements ModelProvider {
  readonly name = "realistic-fake";
  calls = 0;

  async chat(request: ChatRequest): Promise<ProviderResponse> {
    this.calls += 1;

    if (request.task === "extract") {
      return response(
        JSON.stringify({
          name: { first: "Dana" },
          need: ["two outlets not working"],
          address: 123,
          urgency: true,
          preferredTime: ["tomorrow"],
          extra: "this key is not allowed",
        }),
      );
    }

    const intent = systemValue(request.system, "INTENT") ?? "generic";
    const base = (() => {
      switch (intent) {
        case "ask_need":
          return "How can we help today?";
        case "ask_address":
          return "What is the service address?";
        case "ask_urgency":
          return "How soon do you need someone?";
        case "ask_name":
          return "May I have your name?";
        case "ask_time":
          return "What day and time works best?";
        case "booking_offer":
          return "You can pick a time that works for you.";
        case "confirm_booking":
          return "You are on the schedule.";
        default:
          return "Thanks for the details.";
      }
    })();

    const text =
      `${base} \u2014 ${"we will take good care of it. ".repeat(5)}` +
      `\u201cThanks\u201d\u2026 \u{1f527}\u{1f680}`;
    return response(text);
  }
}
