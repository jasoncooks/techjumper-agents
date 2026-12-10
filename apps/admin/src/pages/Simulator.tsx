import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type { SimulationResult, TenantSummary } from "../types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Loading,
  PageHeader,
  cn,
  formatDate,
} from "../ui";

export function SimulatorPage() {
  const [tenants, setTenants] = useState<TenantSummary[] | null>(null);
  const [tenantSlug, setTenantSlug] = useState("south-boston-electric");
  const [phone, setPhone] = useState("+16175550123");
  const [body, setBody] = useState("");
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"missed_call" | "sms" | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .listTenants()
      .then((rows) => {
        if (!alive) return;
        setTenants(rows);
        if (rows.length > 0) {
          setTenantSlug((current) => {
            if (rows.some((row) => row.slug === current)) return current;
            return rows[0]?.slug ?? current;
          });
        }
      })
      .catch((cause: unknown) => {
        if (alive) setError(cause instanceof Error ? cause.message : "Could not load tenants.");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [result]);

  async function run(kind: "missed_call" | "sms", text?: string) {
    setBusy(kind);
    setError(null);
    try {
      const next = await api.simulate({
        tenantSlug,
        kind,
        phone: phone.trim(),
        ...(kind === "sms" ? { body: text ?? "" } : {}),
      });
      setResult(next);
      if (kind === "sms") setBody("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Simulation failed.");
    } finally {
      setBusy(null);
    }
  }

  function sendText(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    void run("sms", body.trim());
  }

  const selected = tenants?.find((tenant) => tenant.slug === tenantSlug) ?? null;

  return (
    <>
      <PageHeader
        title="Simulator"
        subtitle="Run the real engine with the mock transport and mock inference."
        actions={
          result ? (
            <Button
              variant="secondary"
              onClick={() => {
                setResult(null);
                setBody("");
                setError(null);
              }}
            >
              Clear thread
            </Button>
          ) : null
        }
      />

      {error ? <ErrorNotice message={error} /> : null}
      {!tenants && !error ? <Loading label="Loading tenants" /> : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="p-4 sm:p-5">
          <div className="space-y-4">
            <Field label="Tenant">
              <select
                value={tenantSlug}
                onChange={(event) => setTenantSlug(event.target.value)}
                className="w-full rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
              >
                {(tenants ?? []).map((tenant) => (
                  <option key={tenant.id} value={tenant.slug}>
                    {tenant.businessName}
                  </option>
                ))}
              </select>
            </Field>
            {selected ? (
              <p className="text-xs text-slate-500">
                {selected.niche.replace(/_/g, " ")} · {selected.timezone} · {selected.status}
              </p>
            ) : null}

            <Field label="Lead phone">
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+16175550123" />
            </Field>

            <Button className="w-full" onClick={() => void run("missed_call")} disabled={busy !== null || !tenantSlug}>
              {busy === "missed_call" ? "Simulating" : "Simulate missed call"}
            </Button>

            <div className="border-t border-gray-200 pt-4">
              <form onSubmit={sendText} className="space-y-2">
                <Field label="Inbound text as the lead">
                  <textarea
                    rows={3}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder="Hi, two outlets in my kitchen stopped working"
                    className="w-full rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
                  />
                </Field>
                <Button type="submit" variant="secondary" className="w-full" disabled={busy !== null || !body.trim()}>
                  {busy === "sms" ? "Sending" : "Send inbound text"}
                </Button>
              </form>
            </div>

            <p className="text-xs text-slate-500">
              Each action runs the queue to empty, so the thread below is the real stored conversation.
            </p>
          </div>
        </Card>

        <Card className="flex min-h-[480px] flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Live thread</h2>
              {result?.status ? <Badge tone={result.status}>{result.status}</Badge> : null}
              {result?.booking ? <Badge tone={result.booking.status}>booking {result.booking.status}</Badge> : null}
            </div>
            <span className="text-xs text-slate-500">
              {result?.conversationId ? `Conversation ${result.conversationId.slice(0, 8)}` : "No conversation yet"}
            </span>
          </div>

          <div ref={threadRef} className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4">
            {!result || result.transcript.length === 0 ? (
              <EmptyState
                title="Simulate a missed call to start"
                hint="Then send an inbound text as the lead and watch the agents work."
              />
            ) : (
              result.transcript.map((message) => {
                if (message.sender === "system") {
                  return (
                    <div key={message.id} className="flex justify-center">
                      <div className="max-w-[80%] rounded-md border border-gray-200 bg-white px-3 py-1.5 text-center text-xs text-slate-500">
                        {message.body}
                      </div>
                    </div>
                  );
                }
                const outbound = message.direction === "outbound";
                return (
                  <div key={message.id} className={cn("flex", outbound ? "justify-end" : "justify-start")}>
                    <div className={cn("max-w-[80%] sm:max-w-[70%]", outbound ? "items-end" : "items-start")}>
                      <div
                        className={cn(
                          "mb-1 text-xs font-medium capitalize",
                          outbound ? "text-right text-slate-500" : "text-slate-500",
                        )}
                      >
                        {message.sender}
                        {message.agentId ? ` · ${message.agentId}` : ""}
                      </div>
                      <div
                        className={cn(
                          "whitespace-pre-wrap break-words rounded-md border px-3 py-2 text-sm",
                          message.sender === "agent"
                            ? "border-indigo-600 bg-indigo-600 text-white"
                            : outbound
                              ? "border-indigo-200 bg-white text-slate-900"
                              : "border-gray-200 bg-white text-slate-900",
                        )}
                      >
                        {message.body}
                      </div>
                      <div className={cn("mt-1 text-xs text-slate-400", outbound ? "text-right" : "text-left")}>
                        {formatDate(message.at)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {result?.booking ? (
            <div className="border-t border-gray-200 px-4 py-2 text-xs text-slate-600">
              Booking: {result.booking.status} · {result.booking.slotText}
              {result.booking.bookingLink ? ` · ${result.booking.bookingLink}` : ""}
            </div>
          ) : null}
        </Card>
      </div>
    </>
  );
}
