import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type { SimulationResult, TenantSummary } from "../types";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  PageHeader,
  Textarea,
  cn,
  humanize,
} from "../ui";
import { ChatThread, type ThreadMessage } from "../components/ChatThread";
import { bookingStatusChip, conversationStatusChips } from "../statusChips";

function PlayIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.3A8 8 0 1 1 21 12Z" />
      <path d="m10 9 4 3-4 3Z" />
    </svg>
  );
}

function resultChips(result: SimulationResult): Array<{ label: string; tone: string }> {
  if (result.status) return conversationStatusChips(result.status, result.booking?.status);
  if (result.booking) return [bookingStatusChip(result.booking.status)];
  return [];
}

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
  const messages: ThreadMessage[] = (result?.transcript ?? []).map((message) => ({
    id: message.id,
    sender: message.sender,
    direction: message.direction,
    body: message.body,
    at: message.at,
    agentId: message.agentId,
  }));

  if (!tenants && !error) {
    return (
      <>
        <PageHeader title="Simulator" subtitle="Run the real engine with the mock transport and mock inference." />
        <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <CardSkeleton lines={8} />
          <CardSkeleton lines={10} />
        </div>
      </>
    );
  }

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

      <div className={cn("grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]", error && "mt-4")}>
        <Card className="p-5">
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
                {selected.niche.replace(/_/g, " ")} · {selected.timezone} · {humanize(selected.status)}
              </p>
            ) : null}

            <Field label="Lead phone">
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+16175550123" />
            </Field>

            <Button
              className="w-full"
              onClick={() => void run("missed_call")}
              disabled={busy !== null || !tenantSlug}
            >
              {busy === "missed_call" ? "Simulating" : "Simulate missed call"}
            </Button>

            <div className="border-t border-gray-200 pt-4">
              <form onSubmit={sendText} className="space-y-2">
                <Field label="Inbound text as the lead">
                  <Textarea
                    rows={3}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder="Hi, two outlets in my kitchen stopped working"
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

        <Card className="flex h-[560px] flex-col overflow-hidden lg:h-[calc(100vh-17rem)] lg:min-h-[480px]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Live thread</h2>
              {result ? resultChips(result).map((chip) => <Badge key={chip.label} tone={chip.tone}>{chip.label}</Badge>) : null}
            </div>
            <span className="text-xs text-slate-500">
              {result?.conversationId ? `Conversation ${result.conversationId.slice(0, 8)}` : "No conversation yet"}
            </span>
          </div>

          <ChatThread
            messages={messages}
            scrollRef={threadRef}
            empty={
              <EmptyState
                title="Simulate a missed call to start"
                hint="Then send an inbound text as the lead and watch the agents work."
                icon={<PlayIcon />}
                className="h-full"
              />
            }
          />

          {result?.booking ? (
            <div className="border-t border-gray-200 bg-white px-5 py-3 text-xs text-slate-600">
              <span className="font-medium text-slate-700">Booking slot:</span> {result.booking.slotText}
              {result.booking.bookingLink ? <span className="ml-2 text-slate-500">{result.booking.bookingLink}</span> : null}
            </div>
          ) : null}
        </Card>
      </div>
    </>
  );
}
