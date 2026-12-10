import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type {
  InboundEmailSample,
  InboundEmailSimulationResult,
  SimulationResult,
  TenantSummary,
} from "../types";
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
  const [irSample, setIrSample] = useState<InboundEmailSample>("hot");
  const [irFrom, setIrFrom] = useState("");
  const [irSubject, setIrSubject] = useState("");
  const [irBody, setIrBody] = useState("");
  const [irResult, setIrResult] = useState<InboundEmailSimulationResult | null>(null);
  const [irBusy, setIrBusy] = useState(false);
  const irThreadRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (irThreadRef.current) irThreadRef.current.scrollTop = irThreadRef.current.scrollHeight;
  }, [irResult]);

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

  async function runInboundEmail(event: FormEvent) {
    event.preventDefault();
    if (irSample === "custom" && !irBody.trim()) return;
    setIrBusy(true);
    setError(null);
    try {
      const next = await api.simulateInboundEmail({
        tenantSlug,
        sample: irSample,
        ...(irSample === "custom"
          ? {
              from: irFrom.trim(),
              subject: irSubject.trim(),
              body: irBody.trim(),
            }
          : {}),
      });
      setIrResult(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Instant Reply simulation failed.");
    } finally {
      setIrBusy(false);
    }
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
  const irMessages: ThreadMessage[] = (irResult?.transcript ?? []).map((message) => ({
    id: message.id,
    sender: message.sender,
    direction: message.direction,
    body: message.body,
    at: message.at,
    agentId: message.agentId,
  }));
  const irBucketTone =
    irResult?.bucket === "hot"
      ? "error"
      : irResult?.bucket === "qualified"
        ? "live"
        : irResult?.bucket === "unclear"
          ? "warn"
          : irResult?.bucket === "junk"
            ? "paused"
            : "info";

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

      <div className="mt-6">
        <div className="mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Instant Reply</h2>
          <p className="mt-1 text-sm text-slate-500">
            Run a form email through the forwarding inbound path. The sample resets its own lead so repeated runs stay
            clean.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <Card className="p-5">
            <form onSubmit={runInboundEmail} className="space-y-4">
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

              <Field label="Sample">
                <select
                  value={irSample}
                  onChange={(event) => setIrSample(event.target.value as InboundEmailSample)}
                  className="w-full rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
                >
                  <option value="hot">Hot form lead</option>
                  <option value="qualified">Qualified quote request</option>
                  <option value="junk">Junk SEO pitch</option>
                  <option value="forwarded">Forwarded form email</option>
                  <option value="custom">Custom email</option>
                </select>
              </Field>

              {irSample === "custom" ? (
                <>
                  <Field label="From">
                    <Input
                      value={irFrom}
                      onChange={(event) => setIrFrom(event.target.value)}
                      placeholder="wordpress@website.example"
                    />
                  </Field>
                  <Field label="Subject">
                    <Input
                      value={irSubject}
                      onChange={(event) => setIrSubject(event.target.value)}
                      placeholder="New form submission"
                    />
                  </Field>
                  <Field label="Body">
                    <Textarea
                      rows={6}
                      value={irBody}
                      onChange={(event) => setIrBody(event.target.value)}
                      placeholder={"Name: Dana Ruiz\nPhone: (617) 555-0131\nEmail: dana@example.test\nMessage: Half the house has no power"}
                    />
                  </Field>
                </>
              ) : null}

              <Button
                type="submit"
                className="w-full"
                disabled={irBusy || !tenantSlug || (irSample === "custom" && !irBody.trim())}
              >
                {irBusy ? "Running" : "Run inbound email"}
              </Button>
              <p className="text-xs text-slate-500">
                This sets Instant Reply on for the tenant, uses a mock email and calendar connection, and drains the
                queue before returning.
              </p>
            </form>
          </Card>

          <Card className="flex h-[480px] flex-col overflow-hidden lg:h-[calc(100vh-17rem)] lg:min-h-[420px]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-5 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Instant Reply thread</h2>
                {irResult ? (
                  <>
                    {irResult.bucket ? <Badge tone={irBucketTone}>{humanize(irResult.bucket)}</Badge> : null}
                    <Badge tone={irResult.status === "ignored" ? "paused" : "live"}>{humanize(irResult.status)}</Badge>
                    {irResult.reason ? <span className="text-xs text-slate-500">{irResult.reason}</span> : null}
                  </>
                ) : null}
              </div>
              <span className="text-xs text-slate-500">
                {irResult?.conversationId
                  ? `Conversation ${irResult.conversationId.slice(0, 8)}`
                  : "No conversation yet"}
              </span>
            </div>

            <ChatThread
              messages={irMessages}
              scrollRef={irThreadRef}
              empty={
                <EmptyState
                  title="Run an Instant Reply sample"
                  hint="Pick hot, qualified, junk, forwarded, or paste a custom form email."
                  icon={<PlayIcon />}
                  className="h-full"
                />
              }
            />

            {irResult ? (
              <div className="border-t border-gray-200 bg-white px-5 py-3 text-xs text-slate-600">
                <div className="flex flex-wrap gap-4">
                  <span>
                    <span className="font-medium text-slate-700">Owner alerts:</span> {irResult.ownerAlerts.length}
                  </span>
                  <span>
                    <span className="font-medium text-slate-700">Lead texts:</span> {irResult.leadSends.length}
                  </span>
                  <span>
                    <span className="font-medium text-slate-700">Email replies:</span> {irResult.emailReplies.length}
                  </span>
                </div>
                {irResult.ownerAlerts.length > 0 ? (
                  <p className="mt-2 whitespace-pre-wrap text-slate-600">{irResult.ownerAlerts[0]}</p>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>
      </div>
    </>
  );
}
