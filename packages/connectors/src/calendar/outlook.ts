import type { CalendarSource, Slot } from "../types.js";
import { generateOpenSlots } from "./slots.js";

export const GRAPH_CALENDAR_BASE = "https://graph.microsoft.com/v1.0";

export function buildGraphCalendarViewUrl(input: { from: Date; to: Date; baseUrl?: string }): string {
  const baseUrl = input.baseUrl ?? GRAPH_CALENDAR_BASE;
  const params = new URLSearchParams();
  params.set("startDateTime", input.from.toISOString());
  params.set("endDateTime", input.to.toISOString());
  params.set("$select", "start,end,showAs,busy");
  params.set("$top", "200");
  return `${baseUrl}/me/calendarView?${params.toString()}`;
}

export function parseGraphCalendarView(response: {
  value?: Array<{ start?: { dateTime?: string }; end?: { dateTime?: string }; showAs?: string }>;
}): Array<{ start: Date; end: Date }> {
  return (response.value ?? [])
    .filter((event) => event.showAs !== "free" && event.start?.dateTime && event.end?.dateTime)
    .map((event) => ({ start: new Date(event.start?.dateTime as string), end: new Date(event.end?.dateTime as string) }));
}

export function buildGraphEventBody(input: {
  start: Date;
  end: Date;
  summary: string;
  description: string;
  attendeeEmail?: string;
  timezone: string;
}) {
  return {
    subject: input.summary,
    body: { contentType: "text", content: input.description },
    start: { dateTime: input.start.toISOString(), timeZone: input.timezone },
    end: { dateTime: input.end.toISOString(), timeZone: input.timezone },
    ...(input.attendeeEmail
      ? { attendees: [{ emailAddress: { address: input.attendeeEmail }, type: "required" }] }
      : {}),
  };
}

export interface OutlookCalendarSourceOptions {
  accessToken: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class OutlookCalendarSource implements CalendarSource {
  readonly provider = "outlook" as const;
  readonly capabilities = { availability: true, createEvents: true };
  private readonly accessToken: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OutlookCalendarSourceOptions) {
    this.accessToken = options.accessToken;
    this.baseUrl = options.baseUrl ?? GRAPH_CALENDAR_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(json = false): Record<string, string> {
    return {
      authorization: `Bearer ${this.accessToken}`,
      prefer: 'outlook.timezone="UTC"',
      ...(json ? { "content-type": "application/json" } : {}),
    };
  }

  async getOpenSlots(input: Parameters<CalendarSource["getOpenSlots"]>[0]): Promise<Slot[]> {
    const response = await this.fetchImpl(buildGraphCalendarViewUrl({ from: input.from, to: input.to, baseUrl: this.baseUrl }), {
      headers: this.headers(),
    });
    if (!response.ok) throw new Error(`graph calendarView failed: ${response.status}`);
    const busy = parseGraphCalendarView((await response.json()) as Parameters<typeof parseGraphCalendarView>[0]);
    return generateOpenSlots({ ...input, busy });
  }

  async createEvent(input: {
    start: Date;
    end: Date;
    summary: string;
    description: string;
    attendeeEmail?: string;
    timezone: string;
  }): Promise<{ eventId: string; htmlLink?: string }> {
    const response = await this.fetchImpl(`${this.baseUrl}/me/events`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(buildGraphEventBody(input)),
    });
    if (!response.ok) throw new Error(`graph event create failed: ${response.status}`);
    const json = (await response.json()) as { id?: string; webLink?: string };
    return { eventId: json.id ?? `graph-${Date.now()}`, htmlLink: json.webLink };
  }
}
