import { z } from "zod";
import { NICHES } from "./types.js";

export const TIME_OF_DAY_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const weekdayLabels: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const timeOfDay = z.string().regex(TIME_OF_DAY_REGEX, "Use HH:MM in 24 hour time");

export const dayHoursSchema = z.union([
  z.object({ open: timeOfDay, close: timeOfDay }),
  z.object({ closed: z.literal(true) }),
]);
export type DayHours = z.infer<typeof dayHoursSchema>;

export const hoursSchema = z.object({
  mon: dayHoursSchema,
  tue: dayHoursSchema,
  wed: dayHoursSchema,
  thu: dayHoursSchema,
  fri: dayHoursSchema,
  sat: dayHoursSchema,
  sun: dayHoursSchema,
});
export type Hours = z.infer<typeof hoursSchema>;

export const quietHoursSchema = z.object({
  start: timeOfDay.default("21:00"),
  end: timeOfDay.default("08:00"),
  allowLeadInitiated: z.boolean().default(true),
});
export type QuietHours = z.infer<typeof quietHoursSchema>;

export const handoffSchema = z.object({
  keywords: z.array(z.string()).default([]),
  emergencyKeywords: z.array(z.string()).default([]),
  notifyOwner: z.boolean().default(true),
});
export type HandoffConfig = z.infer<typeof handoffSchema>;

export const pricesSchema = z.object({
  quoteFirmPrices: z.literal(false).default(false),
  ranges: z.record(z.string()).default({}),
});
export type PricesConfig = z.infer<typeof pricesSchema>;

export const tenantConfigSchema = z.object({
  businessName: z.string().min(1),
  niche: z.enum(NICHES),
  timezone: z.string().min(1),
  hours: hoursSchema,
  closedDates: z.array(z.string().regex(DATE_REGEX)).default([]),
  services: z.array(z.string()).default([]),
  tone: z.string().default("friendly and plain-spoken"),
  booking: z.object({
    type: z.literal("link"),
    url: z.string().url(),
  }),
  ownerMobiles: z.array(z.string()).default([]),
  quietHours: quietHoursSchema.default({ start: "21:00", end: "08:00", allowLeadInitiated: true }),
  handoff: handoffSchema.default({ keywords: [], emergencyKeywords: [], notifyOwner: true }),
  prices: pricesSchema.default({ quoteFirmPrices: false, ranges: {} }),
  avgJobValue: z.number().nonnegative().optional(),
});
export type TenantConfig = z.infer<typeof tenantConfigSchema>;

export function parseTenantConfig(value: unknown): TenantConfig {
  return tenantConfigSchema.parse(value);
}

export function safeParseTenantConfig(value: unknown) {
  return tenantConfigSchema.safeParse(value);
}

type PlainObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return (override === undefined ? base : (override as T));
  }
  const result: PlainObject = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    const current = result[key];
    if (isPlainObject(current) && isPlainObject(value)) {
      result[key] = deepMerge(current, value);
    } else {
      result[key] = value;
    }
  }
  return result as T;
}

export function isDayClosed(day: DayHours): boolean {
  return "closed" in day && day.closed === true;
}

export function formatDayHours(day: DayHours): string {
  if ("closed" in day) return "closed";
  return `${day.open}-${day.close}`;
}
