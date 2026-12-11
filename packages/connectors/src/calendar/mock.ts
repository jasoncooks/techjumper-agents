import type { CalendarProvider, CalendarSource, Slot } from "../types.js";
import { generateOpenSlots } from "./slots.js";

export interface MockCalendarEvent {
  eventId: string;
  start: Date;
  end: Date;
  summary: string;
  description: string;
  attendeeEmail?: string;
  htmlLink?: string;
}

export interface MockCalendarSourceOptions {
  provider?: Exclude<CalendarProvider, "none">;
  busy?: Array<{ start: Date; end: Date }>;
  bookingLink?: string;
  canCreateEvents?: boolean;
}

export class MockCalendarSource implements CalendarSource {
  readonly provider: Exclude<CalendarProvider, "none">;
  readonly capabilities: { availability: boolean; createEvents: boolean };
  readonly busy: Array<{ start: Date; end: Date }>;
  readonly events: MockCalendarEvent[] = [];
  readonly bookingLink?: string;

  constructor(options: MockCalendarSourceOptions = {}) {
    this.provider = options.provider ?? "google";
    this.busy = [...(options.busy ?? [])];
    this.bookingLink = options.bookingLink;
    this.capabilities = {
      availability: true,
      createEvents: options.canCreateEvents ?? this.provider !== "calendly",
    };
  }

  async getOpenSlots(input: Parameters<CalendarSource["getOpenSlots"]>[0]): Promise<Slot[]> {
    return generateOpenSlots({ ...input, busy: this.busy });
  }

  async createEvent(input: {
    start: Date;
    end: Date;
    summary: string;
    description: string;
    attendeeEmail?: string;
    timezone: string;
  }): Promise<{ eventId: string; htmlLink?: string }> {
    if (!this.capabilities.createEvents) throw new Error(`${this.provider} mock cannot create events`);
    const eventId = `mock-event-${this.events.length + 1}`;
    const event = {
      eventId,
      start: input.start,
      end: input.end,
      summary: input.summary,
      description: input.description,
      attendeeEmail: input.attendeeEmail,
      htmlLink: `https://calendar.example.test/event/${eventId}`,
    };
    this.events.push(event);
    this.busy.push({ start: input.start, end: input.end });
    return { eventId: event.eventId, htmlLink: event.htmlLink };
  }

  seedBusy(blocks: Array<{ start: Date; end: Date }>): void {
    this.busy.push(...blocks);
  }
}
