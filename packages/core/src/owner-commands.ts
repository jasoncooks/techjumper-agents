import { z } from "zod";
import { DATE_REGEX, dayHoursSchema, hoursSchema, weekdayLabels, type TenantConfig, type Weekday } from "./tenant-config.js";
import {
  formatTimeLabel,
  nextMonthDayDate,
  nextWeekdayDate,
  weekdayFromLabel,
} from "./time.js";

export const ownerPatchSchema = z.object({
  hours: hoursSchema.partial().optional(),
  closedDates: z.array(z.string().regex(DATE_REGEX)).optional(),
  addServices: z.array(z.string().min(1)).optional(),
  tenantStatus: z.enum(["paused", "live"]).optional(),
});
export type OwnerPatch = z.infer<typeof ownerPatchSchema>;

export interface OwnerChangeProposal {
  patch: OwnerPatch;
  summary: string;
  command: string;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function monthDayLabel(dateString: string): string {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(
    new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)),
  );
}

function parseClock(hourText: string, minuteText: string | undefined, meridiem: string | undefined): number {
  let hour = Number(hourText);
  const minute = minuteText ? Number(minuteText) : 0;
  const suffix = meridiem?.toLowerCase();
  if (suffix === "pm" && hour < 12) hour += 12;
  if (suffix === "am" && hour === 12) hour = 0;
  return hour * 60 + minute;
}

export function parseTimeRange(text: string): { open: string; close: string } | null {
  const match = text.match(
    /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i,
  );
  if (!match) return null;
  const start = parseClock(match[1] ?? "0", match[2], match[3]);
  let end = parseClock(match[4] ?? "0", match[5], match[6]);
  if (!match[3] && !match[6] && end <= start) end += 12 * 60;
  if (!match[6] && match[3] === "pm" && end < start) end += 12 * 60;
  const openHour = Math.floor(start / 60);
  const openMinute = start % 60;
  const closeHour = Math.floor(end / 60);
  const closeMinute = end % 60;
  if (closeHour > 24 || closeHour === 24 && closeMinute > 0) return null;
  return {
    open: `${String(openHour).padStart(2, "0")}:${String(openMinute).padStart(2, "0")}`,
    close: `${String(closeHour).padStart(2, "0")}:${String(closeMinute).padStart(2, "0")}`,
  };
}

function parseDaySet(text: string): Weekday[] {
  const lower = text.toLowerCase();
  if (lower === "weekdays" || lower === "weekday") return ["mon", "tue", "wed", "thu", "fri"];
  if (lower === "weekend" || lower === "weekends") return ["sat", "sun"];
  const range = lower.match(/^([a-z]+)\s*(?:-|to)\s*([a-z]+)$/);
  if (range) {
    const start = weekdayFromLabel(range[1] ?? "");
    const end = weekdayFromLabel(range[2] ?? "");
    if (start && end) {
      const order: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
      const startIndex = order.indexOf(start);
      const endIndex = order.indexOf(end);
      if (startIndex <= endIndex) return order.slice(startIndex, endIndex + 1);
      return [...order.slice(startIndex), ...order.slice(0, endIndex + 1)];
    }
  }
  const single = weekdayFromLabel(lower);
  return single ? [single] : [];
}

function rangeSummary(open: string, close: string): string {
  return `${formatTimeLabel(open)}-${formatTimeLabel(close)}`;
}

function daysSummary(days: Weekday[]): string {
  if (days.length === 0) return "";
  if (days.length === 1) return weekdayLabels[days[0] as Weekday];
  return `${weekdayLabels[days[0] as Weekday]}-${weekdayLabels[days[days.length - 1] as Weekday]}`;
}

export function parseDeterministicOwnerChange(
  rawText: string,
  options: { config: TenantConfig; now: Date },
): OwnerChangeProposal | null {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const timezone = options.config.timezone;

  if (/^(pause|pause bot|pause assistant|stop assistant)$/.test(lower)) {
    return {
      patch: { tenantStatus: "paused" },
      summary: "pause the assistant",
      command: "pause",
    };
  }
  if (/^(unpause|unpause bot|unpause assistant|resume assistant|start assistant|open back up)$/.test(lower)) {
    return {
      patch: { tenantStatus: "live" },
      summary: "unpause the assistant",
      command: "unpause",
    };
  }

  const addService = text.match(/^add service[:\s]+(.+)$/i);
  if (addService?.[1]) {
    const service = addService[1].trim().replace(/[.]+$/, "");
    return {
      patch: { addServices: [service] },
      summary: `add service ${service}`,
      command: "add_service",
    };
  }

  const closedDate = text.match(/^closed\s+(\d{1,2})[/-](\d{1,2})$/i);
  if (closedDate) {
    const month = Number(closedDate[1]);
    const day = Number(closedDate[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const date = nextMonthDayDate(options.now, timezone, month, day);
      return {
        patch: { closedDates: [date] },
        summary: `closed ${monthDayLabel(date)}`,
        command: "closed_date",
      };
    }
  }

  const closedMonthName = text.match(/^closed\s+([a-z]{3,9})\s+(\d{1,2})$/i);
  if (closedMonthName?.[1]) {
    const month = MONTHS[closedMonthName[1].slice(0, 3).toLowerCase()];
    const day = Number(closedMonthName[2]);
    if (month && day >= 1 && day <= 31) {
      const date = nextMonthDayDate(options.now, timezone, month, day);
      return {
        patch: { closedDates: [date] },
        summary: `closed ${monthDayLabel(date)}`,
        command: "closed_date",
      };
    }
  }

  const closedDay = text.match(/^closed\s+([a-z]+)$/i);
  if (closedDay?.[1]) {
    const day = weekdayFromLabel(closedDay[1]);
    if (day) {
      const date = nextWeekdayDate(options.now, timezone, day);
      return {
        patch: { closedDates: [date] },
        summary: `closed ${weekdayLabels[day]} ${monthDayLabel(date)}`,
        command: "closed_day",
      };
    }
  }

  const openDay = text.match(/^open\s+(.+)$/i);
  if (openDay?.[1]) {
    const days = parseDaySet(openDay[1].split(/\s+/)[0] ?? "");
    const range = parseTimeRange(openDay[1]);
    if (days.length > 0 && range) {
      const hours: Partial<Record<Weekday, { open: string; close: string }>> = {};
      for (const day of days) hours[day] = range;
      return {
        patch: { hours },
        summary: `open ${daysSummary(days)} ${rangeSummary(range.open, range.close)}`,
        command: "open_hours",
      };
    }
  }

  const hoursChange = text.match(/^hours?\s+(.+)$/i);
  if (hoursChange?.[1]) {
    const dayToken = hoursChange[1].split(/\s+/)[0] ?? "";
    const days = parseDaySet(dayToken);
    const range = parseTimeRange(hoursChange[1]);
    if (days.length > 0 && range) {
      const hours: Partial<Record<Weekday, { open: string; close: string }>> = {};
      for (const day of days) hours[day] = range;
      return {
        patch: { hours },
        summary: `hours ${daysSummary(days)} ${rangeSummary(range.open, range.close)}`,
        command: "set_hours",
      };
    }
  }

  return null;
}
