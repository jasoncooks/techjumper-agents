import test from "node:test";
import assert from "node:assert/strict";
import {
  isInQuietHours,
  nextQuietHoursEnd,
  parseDeterministicOwnerChange,
  zonedTimeToUtc,
} from "./index.js";
import { createTenantFromTemplate } from "./niches/index.js";

const tz = "America/New_York";
const quiet = { start: "21:00", end: "08:00", allowLeadInitiated: true };

test("overnight quiet hours wrap across midnight", () => {
  const late = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 23, minute: 0 }, tz);
  const early = zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 7, minute: 30 }, tz);
  const midday = zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 12, minute: 0 }, tz);
  assert.equal(isInQuietHours(late, quiet, tz), true);
  assert.equal(isInQuietHours(early, quiet, tz), true);
  assert.equal(isInQuietHours(midday, quiet, tz), false);
});

test("next quiet hours end resolves to 08:00 local the next morning", () => {
  const late = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 23, minute: 0 }, tz);
  const expected = zonedTimeToUtc({ year: 2026, month: 12, day: 11, hour: 8, minute: 0 }, tz);
  assert.equal(nextQuietHoursEnd(late, quiet, tz).toISOString(), expected.toISOString());
});

test("non-overnight quiet hours end on the same day", () => {
  const window = { start: "13:00", end: "14:00", allowLeadInitiated: true };
  const now = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 13, minute: 10 }, tz);
  const expected = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 14, minute: 0 }, tz);
  assert.equal(nextQuietHoursEnd(now, window, tz).toISOString(), expected.toISOString());
});

test("deterministic owner parser handles closed Friday and open Saturday", () => {
  const { config } = createTenantFromTemplate("electrician", {
    businessName: "South Boston Electric",
    timezone: tz,
    booking: { type: "link", url: "https://calendly.com/example-sbe" },
  });
  const now = zonedTimeToUtc({ year: 2026, month: 12, day: 10, hour: 10, minute: 0 }, tz);
  const closed = parseDeterministicOwnerChange("closed Friday", { config, now });
  assert.ok(closed);
  assert.deepEqual(closed?.patch.closedDates, ["2026-12-11"]);
  assert.match(closed?.summary ?? "", /Friday/);

  const open = parseDeterministicOwnerChange("open saturday 9-1", { config, now });
  assert.ok(open);
  assert.deepEqual(open?.patch.hours?.sat, { open: "09:00", close: "13:00" });
});
