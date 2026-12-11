import type { CalendarSource, Slot } from "../types.js";

export const CALENDLY_API_BASE = "https://api.calendly.com";

export function buildCalendlyAvailableTimesUrl(input: {
  eventType: string;
  from: Date;
  to: Date;
  baseUrl?: string;
}): string {
  const baseUrl = input.baseUrl ?? CALENDLY_API_BASE;
  const params = new URLSearchParams();
  params.set("event_type", input.eventType);
  params.set("start_time", input.from.toISOString());
  params.set("end_time", input.to.toISOString());
  return `${baseUrl}/event_type_available_times?${params.toString()}`;
}

export function parseCalendlyAvailableTimes(response: {
  collection?: Array<{ start_time?: string; status?: string }>;
}, slotMinutes: number): Slot[] {
  return (response.collection ?? [])
    .filter((entry) => entry.start_time && (!entry.status || entry.status === "available"))
    .map((entry) => {
      const start = new Date(entry.start_time as string);
      return { start, end: new Date(start.getTime() + slotMinutes * 60_000) };
    });
}

export interface CalendlyCalendarSourceOptions {
  token?: string;
  eventTypeUri?: string;
  bookingLink?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class CalendlyCalendarSource implements CalendarSource {
  readonly provider = "calendly" as const;
  readonly capabilities: { availability: boolean; createEvents: boolean };
  readonly bookingLink?: string;
  private readonly token?: string;
  private readonly eventTypeUri?: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CalendlyCalendarSourceOptions) {
    this.token = options.token;
    this.eventTypeUri = options.eventTypeUri;
    this.bookingLink = options.bookingLink;
    this.baseUrl = options.baseUrl ?? CALENDLY_API_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.capabilities = { availability: Boolean(this.token && this.eventTypeUri), createEvents: false };
  }

  async getOpenSlots(input: Parameters<CalendarSource["getOpenSlots"]>[0]): Promise<Slot[]> {
    if (!this.token || !this.eventTypeUri) return [];
    const response = await this.fetchImpl(
      buildCalendlyAvailableTimesUrl({
        eventType: this.eventTypeUri,
        from: input.from,
        to: input.to,
        baseUrl: this.baseUrl,
      }),
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!response.ok) throw new Error(`calendly availability failed: ${response.status}`);
    const slots = parseCalendlyAvailableTimes(
      (await response.json()) as Parameters<typeof parseCalendlyAvailableTimes>[0],
      input.slotMinutes,
    );
    return slots.slice(0, input.max);
  }
}
