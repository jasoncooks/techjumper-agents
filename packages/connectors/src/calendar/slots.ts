import {
  addDaysToDateString,
  dateStringFromParts,
  getZonedParts,
  minutesOfDay,
  zonedTimeToUtc,
  type Weekday,
} from "@tj/core";
import type { Slot, TenantHours } from "../types.js";

export interface GenerateSlotsInput {
  from: Date;
  to: Date;
  slotMinutes: number;
  timezone: string;
  hours: TenantHours;
  closedDates: string[];
  max: number;
  busy?: Array<{ start: Date; end: Date }>;
  now?: Date;
  minLeadMinutes?: number;
}

const WEEKDAY_KEYS: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function overlaps(slot: Slot, busy: Array<{ start: Date; end: Date }>): boolean {
  return busy.some((block) => slot.start < block.end && slot.end > block.start);
}

export function generateOpenSlots(input: GenerateSlotsInput): Slot[] {
  const now = input.now ?? new Date();
  const earliest = new Date(Math.max(input.from.getTime(), now.getTime() + (input.minLeadMinutes ?? 120) * 60_000));
  const startParts = getZonedParts(earliest, input.timezone);
  const endParts = getZonedParts(input.to, input.timezone);
  const lastDate = dateStringFromParts(endParts);
  let date = dateStringFromParts(startParts);
  const slots: Slot[] = [];
  let guard = 0;
  while (date <= lastDate && guard < 120) {
    guard += 1;
    const [year, month, day] = date.split("-").map(Number);
    const dayIndex = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
    const dayKey = WEEKDAY_KEYS[dayIndex] ?? "mon";
    const hours = input.hours[dayKey];
    if (hours && !("closed" in hours) && !input.closedDates.includes(date)) {
      const open = minutesOfDay(hours.open);
      const close = minutesOfDay(hours.close);
      for (let minute = open; minute + input.slotMinutes <= close; minute += input.slotMinutes) {
        const start = zonedTimeToUtc(
          { year: year ?? 1970, month: month ?? 1, day: day ?? 1, hour: Math.floor(minute / 60), minute: minute % 60 },
          input.timezone,
        );
        if (start < earliest || start > input.to) continue;
        const end = new Date(start.getTime() + input.slotMinutes * 60_000);
        const slot = { start, end };
        if (!overlaps(slot, input.busy ?? [])) {
          slots.push(slot);
          if (slots.length >= input.max) return slots;
        }
      }
    }
    date = addDaysToDateString(date, 1);
  }
  return slots;
}

export function formatSlotLabel(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  return `${values.weekday ?? ""} ${values.month ?? ""} ${values.day ?? ""}, ${values.hour ?? ""}:${values.minute ?? ""} ${values.dayPeriod ?? ""}`.trim();
}

export function formatSlotList(slots: Slot[], timezone: string): string {
  return slots
    .map((slot, index) => `${index + 1}) ${formatSlotLabel(slot.start, timezone)}`)
    .join(" ");
}

export function slotText(slot: Slot, timezone: string): string {
  return formatSlotLabel(slot.start, timezone);
}
