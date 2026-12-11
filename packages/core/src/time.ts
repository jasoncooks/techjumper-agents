import type { QuietHours, Weekday } from "./tenant-config.js";

const WEEKDAY_BY_LABEL: Record<string, Weekday> = {
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
  Sun: "sun",
};

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: Weekday;
}

export function getZonedParts(date: Date, timezone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(date);
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  const weekday = WEEKDAY_BY_LABEL[values.weekday ?? "Mon"] ?? "mon";
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    weekday,
  };
}

export function minutesOfDay(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

export function isInQuietHours(now: Date, quiet: QuietHours, timezone: string): boolean {
  const parts = getZonedParts(now, timezone);
  const current = parts.hour * 60 + parts.minute;
  const start = minutesOfDay(quiet.start);
  const end = minutesOfDay(quiet.end);
  if (start === end) return false;
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

export function addDaysToDateString(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return shifted.toISOString().slice(0, 10);
}

export function dateStringFromParts(parts: { year: number; month: number; day: number }): string {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function zonedTimeToUtc(
  parts: { year: number; month: number; day: number; hour: number; minute: number },
  timezone: string,
): Date {
  const utcGuess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);
  const asZoned = getZonedParts(new Date(utcGuess), timezone);
  const zonedGuess = Date.UTC(
    asZoned.year,
    asZoned.month - 1,
    asZoned.day,
    asZoned.hour,
    asZoned.minute,
    0,
    0,
  );
  const offset = zonedGuess - utcGuess;
  return new Date(utcGuess - offset);
}

export function nextQuietHoursEnd(now: Date, quiet: QuietHours, timezone: string): Date {
  const parts = getZonedParts(now, timezone);
  const end = minutesOfDay(quiet.end);
  const current = parts.hour * 60 + parts.minute;
  const daysAhead = current < end ? 0 : 1;
  const endParts = {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: Math.floor(end / 60),
    minute: end % 60,
  };
  const baseDate = dateStringFromParts(endParts);
  const targetDate = addDaysToDateString(baseDate, daysAhead);
  const [year, month, day] = targetDate.split("-").map(Number);
  return zonedTimeToUtc(
    { year: year ?? parts.year, month: month ?? parts.month, day: day ?? parts.day, hour: endParts.hour, minute: endParts.minute },
    timezone,
  );
}

export function formatDateInTimezone(date: Date, timezone: string): string {
  return dateStringFromParts(getZonedParts(date, timezone));
}

const WEEKDAY_INDEX: Record<Weekday, number> = {
  mon: 0,
  tue: 1,
  wed: 2,
  thu: 3,
  fri: 4,
  sat: 5,
  sun: 6,
};

export function weekdayIndex(weekday: Weekday): number {
  return WEEKDAY_INDEX[weekday];
}

export function weekdayFromLabel(label: string): Weekday | null {
  const key = label.slice(0, 3).toLowerCase();
  if (key in WEEKDAY_INDEX) return key as Weekday;
  if (key === "tue") return "tue";
  return null;
}

export function nextWeekdayDate(now: Date, timezone: string, weekday: Weekday): string {
  const parts = getZonedParts(now, timezone);
  const today = dateStringFromParts(parts);
  const currentIndex = WEEKDAY_INDEX[parts.weekday];
  const targetIndex = WEEKDAY_INDEX[weekday];
  const delta = (targetIndex - currentIndex + 7) % 7;
  return addDaysToDateString(today, delta);
}

export function nextMonthDayDate(now: Date, timezone: string, month: number, day: number): string {
  const parts = getZonedParts(now, timezone);
  const today = dateStringFromParts(parts);
  const candidate = `${String(parts.year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (candidate >= today) return candidate;
  return `${String(parts.year + 1).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatHumanDate(dateString: string): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatTimeLabel(value: string): string {
  const [hourValue, minuteValue] = value.split(":").map(Number);
  const hour = hourValue ?? 0;
  const minute = minuteValue ?? 0;
  const suffix = hour >= 12 ? "pm" : "am";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${twelve}${suffix}` : `${twelve}:${String(minute).padStart(2, "0")}${suffix}`;
}
