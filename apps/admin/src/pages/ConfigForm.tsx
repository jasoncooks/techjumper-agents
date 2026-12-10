import { useEffect, useState } from "react";
import { api } from "../api";
import type { TenantConfig, TenantDetail, Weekday } from "../types";
import {
  Button,
  Card,
  Checkbox,
  ErrorNotice,
  Field,
  Input,
  SuccessNotice,
  Textarea,
  Toggle,
  splitLines,
} from "../ui";

const WEEKDAYS: Array<{ id: Weekday; label: string }> = [
  { id: "mon", label: "Monday" },
  { id: "tue", label: "Tuesday" },
  { id: "wed", label: "Wednesday" },
  { id: "thu", label: "Thursday" },
  { id: "fri", label: "Friday" },
  { id: "sat", label: "Saturday" },
  { id: "sun", label: "Sunday" },
];

interface DayForm {
  closed: boolean;
  open: string;
  close: string;
}

interface FormState {
  hours: Record<Weekday, DayForm>;
  closedDates: string;
  services: string;
  tone: string;
  bookingUrl: string;
  ownerMobiles: string;
  quietStart: string;
  quietEnd: string;
  allowLeadInitiated: boolean;
  keywords: string;
  emergencyKeywords: string;
  notifyOwner: boolean;
}

function toForm(config: TenantConfig): FormState {
  const hours = {} as Record<Weekday, DayForm>;
  for (const day of WEEKDAYS) {
    const value = config.hours[day.id];
    const closed = Boolean(value && "closed" in value && value.closed);
    hours[day.id] = {
      closed,
      open: value && "open" in value ? value.open ?? "09:00" : "09:00",
      close: value && "close" in value ? value.close ?? "17:00" : "17:00",
    };
  }
  return {
    hours,
    closedDates: config.closedDates.join("\n"),
    services: config.services.join("\n"),
    tone: config.tone,
    bookingUrl: config.booking.url,
    ownerMobiles: config.ownerMobiles.join("\n"),
    quietStart: config.quietHours.start,
    quietEnd: config.quietHours.end,
    allowLeadInitiated: config.quietHours.allowLeadInitiated,
    keywords: config.handoff.keywords.join("\n"),
    emergencyKeywords: config.handoff.emergencyKeywords.join("\n"),
    notifyOwner: config.handoff.notifyOwner,
  };
}

export function ConfigForm({
  detail,
  onSaved,
}: {
  detail: TenantDetail;
  onSaved: (config: TenantConfig, version: number) => void;
}) {
  const config = detail.config?.config ?? null;
  const [form, setForm] = useState<FormState | null>(config ? toForm(config) : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setForm(config ? toForm(config) : null);
    setError(null);
    setSaved(false);
  }, [detail.tenant.id, detail.config?.version, config]);

  if (!config || !form) {
    return (
      <Card className="p-5">
        <p className="text-sm text-slate-500">This tenant has no config row yet.</p>
      </Card>
    );
  }

  function patchDay(day: Weekday, patch: Partial<DayForm>) {
    setSaved(false);
    setForm((current) =>
      current ? { ...current, hours: { ...current.hours, [day]: { ...current.hours[day], ...patch } } } : current,
    );
  }

  function patch<K extends keyof FormState>(key: K, value: FormState[K]) {
    setSaved(false);
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save() {
    if (!form || !config) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const hours = {} as TenantConfig["hours"];
      for (const day of WEEKDAYS) {
        const value = form.hours[day.id];
        hours[day.id] = value.closed ? { closed: true } : { open: value.open, close: value.close };
      }
      const next: TenantConfig = {
        ...config,
        hours,
        closedDates: splitLines(form.closedDates),
        services: splitLines(form.services),
        tone: form.tone.trim(),
        booking: { type: "link", url: form.bookingUrl.trim() },
        ownerMobiles: splitLines(form.ownerMobiles),
        quietHours: {
          start: form.quietStart,
          end: form.quietEnd,
          allowLeadInitiated: form.allowLeadInitiated,
        },
        handoff: {
          keywords: splitLines(form.keywords),
          emergencyKeywords: splitLines(form.emergencyKeywords),
          notifyOwner: form.notifyOwner,
        },
      };
      const result = await api.updateConfig(detail.tenant.id, next);
      onSaved(result.config, result.version);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save config.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-slate-900">Business hours</h2>
        <p className="mt-1 text-sm text-slate-500">Closed days and closed dates are always handled as closed.</p>
        <div className="mt-4 space-y-2">
          {WEEKDAYS.map((day) => {
            const value = form.hours[day.id];
            return (
              <div
                key={day.id}
                className="flex flex-col gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 sm:flex-row sm:items-center"
              >
                <div className="flex w-full items-center justify-between gap-3 sm:w-56">
                  <span className="text-sm font-medium text-slate-700">{day.label}</span>
                  <Checkbox
                    label="Closed"
                    checked={value.closed}
                    onChange={(checked) => patchDay(day.id, { closed: checked })}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="time"
                    value={value.open}
                    disabled={value.closed}
                    onChange={(event) => patchDay(day.id, { open: event.target.value })}
                    className="w-32"
                  />
                  <span className="text-sm text-slate-500">to</span>
                  <Input
                    type="time"
                    value={value.close}
                    disabled={value.closed}
                    onChange={(event) => patchDay(day.id, { close: event.target.value })}
                    className="w-32"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-slate-900">Messaging and booking</h2>
        <p className="mt-1 text-sm text-slate-500">How the agents present the business and hand off bookings.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Closed dates" hint="One YYYY-MM-DD date per line.">
            <Textarea
              rows={3}
              value={form.closedDates}
              onChange={(event) => patch("closedDates", event.target.value)}
              placeholder="2026-12-24"
            />
          </Field>
          <Field label="Services" hint="One service per line.">
            <Textarea
              rows={3}
              value={form.services}
              onChange={(event) => patch("services", event.target.value)}
              placeholder="Panel upgrades"
            />
          </Field>
          <Field label="Tone">
            <Input value={form.tone} onChange={(event) => patch("tone", event.target.value)} />
          </Field>
          <Field label="Booking link">
            <Input
              type="url"
              value={form.bookingUrl}
              onChange={(event) => patch("bookingUrl", event.target.value)}
              placeholder="https://calendly.com/business"
            />
          </Field>
          <Field label="Owner mobiles" hint="E.164 numbers, one per line.">
            <Textarea
              rows={3}
              value={form.ownerMobiles}
              onChange={(event) => patch("ownerMobiles", event.target.value)}
              placeholder="+16175550191"
            />
          </Field>
          <div className="space-y-4">
            <Field label="Quiet hours">
              <div className="flex items-center gap-2">
                <Input
                  type="time"
                  value={form.quietStart}
                  onChange={(event) => patch("quietStart", event.target.value)}
                  className="w-32"
                />
                <span className="text-sm text-slate-500">to</span>
                <Input
                  type="time"
                  value={form.quietEnd}
                  onChange={(event) => patch("quietEnd", event.target.value)}
                  className="w-32"
                />
              </div>
            </Field>
            <div className="flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2">
              <div>
                <p className="text-sm font-medium text-slate-700">Allow lead initiated replies</p>
                <p className="mt-0.5 text-xs text-slate-500">Reply to leads who just called or texted during quiet hours.</p>
              </div>
              <Toggle
                checked={form.allowLeadInitiated}
                onChange={(checked) => patch("allowLeadInitiated", checked)}
                label="Allow lead initiated replies"
              />
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-slate-900">Handoff</h2>
        <p className="mt-1 text-sm text-slate-500">Keywords that stop the agent and bring in the owner.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Field label="Handoff keywords" hint="One keyword or phrase per line.">
            <Textarea
              rows={3}
              value={form.keywords}
              onChange={(event) => patch("keywords", event.target.value)}
              placeholder="human"
            />
          </Field>
          <Field label="Emergency keywords" hint="One keyword or phrase per line.">
            <Textarea
              rows={3}
              value={form.emergencyKeywords}
              onChange={(event) => patch("emergencyKeywords", event.target.value)}
              placeholder="gas smell"
            />
          </Field>
        </div>
        <div className="mt-4 flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2">
          <div>
            <p className="text-sm font-medium text-slate-700">Notify the owner on handoff</p>
            <p className="mt-0.5 text-xs text-slate-500">Send an owner text whenever the agent hands off a lead.</p>
          </div>
          <Toggle
            checked={form.notifyOwner}
            onChange={(checked) => patch("notifyOwner", checked)}
            label="Notify the owner on handoff"
          />
        </div>
      </Card>

      {error ? <ErrorNotice message={error} /> : null}
      {saved ? <SuccessNotice message="Config saved." /> : null}

      <div className="flex flex-col gap-3 border-t border-gray-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-xs text-slate-500">Current version {detail.config?.version ?? 0}</span>
        <Button onClick={() => void save()} disabled={busy}>
          {busy ? "Saving" : "Save config"}
        </Button>
      </div>
    </div>
  );
}
