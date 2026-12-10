import type { CalendarSource, Slot } from "../types.js";
import { generateOpenSlots } from "./slots.js";

export const GOOGLE_CALENDAR_BASE = "https://www.googleapis.com/calendar/v3";

export function buildGoogleFreeBusyBody(input: { from: Date; to: Date; timezone: string; calendarId?: string }) {
  return {
    timeMin: input.from.toISOString(),
    timeMax: input.to.toISOString(),
    timeZone: input.timezone,
    items: [{ id: input.calendarId ?? "primary" }],
  };
}

export function parseGoogleFreeBusy(response: {
  calendars?: Record<string, { busy?: Array<{ start?: string; end?: string }> }>;
}, calendarId = "primary"): Array<{ start: Date; end: Date }> {
  const busy = response.calendars?.[calendarId]?.busy ?? [];
  return busy
    .filter((block) => block.start && block.end)
    .map((block) => ({ start: new Date(block.start as string), end: new Date(block.end as string) }));
}

export function buildGoogleEventBody(input: {
  start: Date;
  end: Date;
  summary: string;
  description: string;
  attendeeEmail?: string;
  timezone: string;
}) {
  return {
    summary: input.summary,
    description: input.description,
    start: { dateTime: input.start.toISOString(), timeZone: input.timezone },
    end: { dateTime: input.end.toISOString(), timeZone: input.timezone },
    ...(input.attendeeEmail ? { attendees: [{ email: input.attendeeEmail }] } : {}),
  };
}

export interface GoogleCalendarSourceOptions {
  accessToken: string;
  calendarId?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class GoogleCalendarSource implements CalendarSource {
  readonly provider = "google" as const;
  readonly capabilities = { availability: true, createEvents: true };
  private readonly accessToken: string;
  private readonly calendarId: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GoogleCalendarSourceOptions) {
    this.accessToken = options.accessToken;
    this.calendarId = options.calendarId ?? "primary";
    this.baseUrl = options.baseUrl ?? GOOGLE_CALENDAR_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(json = false): Record<string, string> {
    return {
      authorization: `Bearer ${this.accessToken}`,
      ...(json ? { "content-type": "application/json" } : {}),
    };
  }

  async getOpenSlots(input: Parameters<CalendarSource["getOpenSlots"]>[0]): Promise<Slot[]> {
    const response = await this.fetchImpl(`${this.baseUrl}/freeBusy`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(buildGoogleFreeBusyBody({ ...input, calendarId: this.calendarId })),
    });
    if (!response.ok) throw new Error(`google freeBusy failed: ${response.status}`);
    const busy = parseGoogleFreeBusy((await response.json()) as Parameters<typeof parseGoogleFreeBusy>[0], this.calendarId);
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
    const response = await this.fetchImpl(
      `${this.baseUrl}/calendars/${encodeURIComponent(this.calendarId)}/events`,
      {
        method: "POST",
        headers: this.headers(true),
        body: JSON.stringify(buildGoogleEventBody(input)),
      },
    );
    if (!response.ok) throw new Error(`google event insert failed: ${response.status}`);
    const json = (await response.json()) as { id?: string; htmlLink?: string };
    return { eventId: json.id ?? `google-${Date.now()}`, htmlLink: json.htmlLink };
  }
}
