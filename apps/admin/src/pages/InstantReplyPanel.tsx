import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AgentView, ConnectionsResponse, InstantReplySummary } from "../types";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  ErrorNotice,
  SectionTitle,
  StatCard,
  SuccessNotice,
  Toggle,
  cn,
  formatRelative,
  humanize,
} from "../ui";
import { connectionStatusChip } from "../statusChips";

const providerLabels: Record<string, string> = {
  gmail: "Gmail",
  outlook: "Outlook",
  yahoo: "Yahoo",
  aol: "AOL",
  zoho: "Zoho Mail",
  icloud: "iCloud Mail",
  forwarding: "Forwarding",
  google: "Google Calendar",
  calendly: "Calendly",
};

function providerLabel(provider: string): string {
  return providerLabels[provider] ?? humanize(provider);
}

async function copyToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  document.execCommand("copy");
  document.body.removeChild(field);
}

function medianLabel(summary: InstantReplySummary | null): string {
  const value = summary?.counts.medianReplySeconds;
  return value === null || value === undefined ? "none" : `${Math.round(value)}s`;
}

export function InstantReplyPanel({
  tenantId,
  agent,
  onUpdated,
}: {
  tenantId: string;
  agent: AgentView | undefined;
  onUpdated: (agentId: string, enabled: boolean) => void;
}) {
  const [connections, setConnections] = useState<ConnectionsResponse | null>(null);
  const [summary, setSummary] = useState<InstantReplySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [nextConnections, nextSummary] = await Promise.all([
      api.getConnections(tenantId),
      api.getInstantReplySummary(tenantId),
    ]);
    setConnections(nextConnections);
    setSummary(nextSummary);
  }, [tenantId]);

  useEffect(() => {
    let alive = true;
    setConnections(null);
    setSummary(null);
    load().catch((cause: unknown) => {
      if (alive) setError(cause instanceof Error ? cause.message : "Could not load Instant Reply details.");
    });
    return () => {
      alive = false;
    };
  }, [load]);

  async function reload() {
    try {
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reload Instant Reply details.");
    }
  }

  async function toggleAgent() {
    if (!agent) return;
    setBusy("toggle");
    setError(null);
    setNotice(null);
    try {
      await api.updateAgent(tenantId, agent.id, { enabled: !agent.enabled });
      onUpdated(agent.id, !agent.enabled);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update Instant Reply.");
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    setBusy("copy-link");
    setError(null);
    setNotice(null);
    try {
      const link = await api.createConnectLink(tenantId);
      await copyToClipboard(link.url);
      setNotice("Connect link copied.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create a connect link.");
    } finally {
      setBusy(null);
    }
  }

  async function textLink() {
    setBusy("text-link");
    setError(null);
    setNotice(null);
    try {
      await api.sendConnectLink(tenantId);
      setNotice("Connect link texted to the owner.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not text the connect link.");
    } finally {
      setBusy(null);
    }
  }

  async function copyForwarding() {
    if (!connections?.forwardingAddress) return;
    setBusy("copy-forwarding");
    setError(null);
    setNotice(null);
    try {
      await copyToClipboard(connections.forwardingAddress);
      setNotice("Forwarding address copied.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not copy the forwarding address.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(kind: "email" | "calendar", provider: string) {
    const key = `disconnect:${kind}:${provider}`;
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await api.disconnectConnection(tenantId, kind, provider);
      setNotice(`${providerLabel(provider)} disconnected.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not disconnect the connection.");
    } finally {
      setBusy(null);
    }
  }

  if (!connections || !summary) {
    if (error) {
      return (
        <div className="space-y-4">
          <ErrorNotice message={error} />
          <Button variant="secondary" onClick={() => void reload()}>
            Retry
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <CardSkeleton lines={4} />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <CardSkeleton key={index} lines={1} />
          ))}
        </div>
        <CardSkeleton lines={5} />
      </div>
    );
  }

  const inboxConnections = connections.email.filter((connection) => connection.provider !== "forwarding");
  const counts = summary.counts;
  const enabled = agent?.enabled ?? false;

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      {notice ? <SuccessNotice message={notice} /> : null}

      <Card className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">Instant Reply</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Answers web form emails within seconds, texts the lead real open times, and pages the owner for hot
              leads.
            </p>
            <p className="mt-2 text-sm text-slate-700">{summary.line}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <Toggle
              checked={enabled}
              disabled={busy === "toggle" || !agent}
              onChange={() => void toggleAgent()}
              label="Instant Reply enabled"
            />
            <Button variant="secondary" onClick={() => void copyLink()} disabled={busy !== null}>
              {busy === "copy-link" ? "Copying" : "Copy connect link"}
            </Button>
            <Button variant="secondary" onClick={() => void textLink()} disabled={busy !== null}>
              {busy === "text-link" ? "Texting" : "Text link to owner"}
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Form leads" value={counts.formLeads} hint="Last 7 days" />
        <StatCard label="Replied" value={counts.replied} hint="Last 7 days" />
        <StatCard label="Booked" value={counts.booked} hint="Last 7 days" />
        <StatCard label="Median reply" value={medianLabel(summary)} hint="Received to first reply" />
      </div>

      <Card className="p-5">
        <SectionTitle hint="Works with any email account">Forwarding address</SectionTitle>
        {connections.forwardingAddress ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <code className="min-w-0 break-all rounded-md border border-gray-200 bg-gray-50 px-3 py-2 font-mono text-xs text-slate-700">
              {connections.forwardingAddress}
            </code>
            <Button
              variant="secondary"
              className="shrink-0"
              onClick={() => void copyForwarding()}
              disabled={busy !== null}
            >
              {busy === "copy-forwarding" ? "Copying" : "Copy address"}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No forwarding address yet. Turn Instant Reply on to create one.</p>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Point a website form notification or an auto-forward rule at this address. Forwarding cannot send email
          replies, so leads with a phone number get a text.
        </p>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Email connections</h2>
          <span className="text-xs text-slate-500">{inboxConnections.length}</span>
        </div>
        {inboxConnections.length === 0 ? (
          <EmptyState
            title="No inbox connected"
            hint="Text the owner a connect link, or use the forwarding address."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Account</th>
                  <th className="px-4 py-3 font-medium">Last sync</th>
                  <th className="px-4 py-3 font-medium">Last error</th>
                  <th className="px-5 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {inboxConnections.map((connection) => {
                  const chip = connectionStatusChip(connection.status);
                  const key = `disconnect:email:${connection.provider}`;
                  return (
                    <tr key={connection.id} className="border-b border-gray-100 align-top last:border-0">
                      <td className="px-5 py-4 font-medium text-slate-900">{providerLabel(connection.provider)}</td>
                      <td className="px-4 py-4">
                        <Badge tone={chip.tone}>{chip.label}</Badge>
                      </td>
                      <td className="px-4 py-4 text-slate-700">{connection.accountEmail ?? "none"}</td>
                      <td className="px-4 py-4 text-slate-600">{formatRelative(connection.lastSyncAt)}</td>
                      <td className="px-4 py-4 text-slate-600">{connection.lastError ?? "none"}</td>
                      <td className="px-5 py-4">
                        <Button
                          variant="secondary"
                          onClick={() => void disconnect("email", connection.provider)}
                          disabled={busy !== null || connection.status === "disconnected"}
                        >
                          {busy === key ? "Disconnecting" : "Disconnect"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">Calendar connections</h2>
          <span className="text-xs text-slate-500">{connections.calendar.length}</span>
        </div>
        {connections.calendar.length === 0 ? (
          <EmptyState
            title="No calendar connected"
            hint="Connect a calendar from the connect link so replies include real open times."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Account</th>
                  <th className="px-4 py-3 font-medium">Last sync</th>
                  <th className="px-4 py-3 font-medium">Last error</th>
                  <th className="px-5 py-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {connections.calendar.map((connection) => {
                  const chip = connectionStatusChip(connection.status);
                  const key = `disconnect:calendar:${connection.provider}`;
                  return (
                    <tr key={connection.id} className="border-b border-gray-100 align-top last:border-0">
                      <td className="px-5 py-4 font-medium text-slate-900">{providerLabel(connection.provider)}</td>
                      <td className="px-4 py-4">
                        <Badge tone={chip.tone}>{chip.label}</Badge>
                      </td>
                      <td className="px-4 py-4 text-slate-700">{connection.accountEmail ?? "none"}</td>
                      <td className="px-4 py-4 text-slate-600">{formatRelative(connection.lastSyncAt)}</td>
                      <td className="px-4 py-4 text-slate-600">{connection.lastError ?? "none"}</td>
                      <td className="px-5 py-4">
                        <Button
                          variant="secondary"
                          onClick={() => void disconnect("calendar", connection.provider)}
                          disabled={busy !== null || connection.status === "disconnected"}
                        >
                          {busy === key ? "Disconnecting" : "Disconnect"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className={cn("text-xs text-slate-500", !enabled && "text-slate-400")}>
        Instant Reply is {enabled ? "on" : "off"} for this tenant. Turning it on creates the forwarding address and
        lets the worker process new form emails.
      </p>
    </div>
  );
}
