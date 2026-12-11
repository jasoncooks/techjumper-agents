import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api } from "../api";
import { navigate } from "../router";
import type { Tenant, TenantDetail } from "../types";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  ErrorNotice,
  PageHeader,
  Skeleton,
  StatCard,
  cn,
  formatDate,
  humanize,
} from "../ui";
import { AgentsPanel } from "./AgentsPanel";
import { ConfigForm } from "./ConfigForm";
import { ConversationsPanel } from "./ConversationsPanel";
import { InstantReplyPanel } from "./InstantReplyPanel";
import { OwnerTextsPanel } from "./OwnerTextsPanel";

type Tab = "overview" | "config" | "agents" | "instant-reply" | "conversations" | "owner";

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "config", label: "Config" },
  { id: "agents", label: "Agents" },
  { id: "instant-reply", label: "Instant Reply" },
  { id: "conversations", label: "Conversations" },
  { id: "owner", label: "Owner texts" },
];

export function TenantDetailPage({ tenantId }: { tenantId: string }) {
  const [detail, setDetail] = useState<TenantDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDetail(await api.getTenant(tenantId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tenant.");
    }
  }, [tenantId]);

  useEffect(() => {
    setDetail(null);
    setTab("overview");
    void load();
  }, [load]);

  async function setStatus(status: "pause" | "resume") {
    setStatusBusy(true);
    setStatusError(null);
    try {
      const updated = (await api.setTenantStatus(tenantId, status)) as Tenant;
      setDetail((current) => (current ? { ...current, tenant: { ...current.tenant, ...updated } } : current));
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : "Could not change status.");
    } finally {
      setStatusBusy(false);
    }
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    const nextId = tabs[next]?.id;
    if (!nextId) return;
    setTab(nextId);
    tabRefs.current[next]?.focus();
  }

  if (error) {
    return (
      <>
        <PageHeader
          title="Tenant"
          actions={
            <Button variant="secondary" onClick={() => navigate("tenants")}>
              Back to tenants
            </Button>
          }
        />
        <ErrorNotice message={error} />
      </>
    );
  }

  if (!detail) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <CardSkeleton key={index} lines={1} />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <CardSkeleton lines={6} />
          <CardSkeleton lines={4} />
        </div>
      </div>
    );
  }

  const tenant = detail.tenant;
  const enabledAgents = detail.agents.filter((agent) => agent.enabled).length;
  const meta = [tenant.slug, tenant.niche.replace(/_/g, " "), tenant.timezone].join(" · ");
  const counts = detail.counts;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span>{tenant.businessName}</span>
            <Badge tone={tenant.status}>{humanize(tenant.status)}</Badge>
          </span>
        }
        subtitle={meta}
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate("tenants")}>
              Back to tenants
            </Button>
            {tenant.status === "paused" ? (
              <Button onClick={() => void setStatus("resume")} disabled={statusBusy}>
                {statusBusy ? "Resuming" : "Resume tenant"}
              </Button>
            ) : (
              <Button onClick={() => void setStatus("pause")} disabled={statusBusy}>
                {statusBusy ? "Pausing" : "Pause tenant"}
              </Button>
            )}
          </>
        }
      />

      {statusError ? <ErrorNotice message={statusError} /> : null}

      <div role="tablist" aria-label="Tenant sections" className="flex flex-wrap gap-1 border-b border-gray-200">
        {tabs.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
            type="button"
            role="tab"
            id={`tenant-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls="tenant-panel"
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-600",
              tab === item.id
                ? "border-indigo-600 text-indigo-700"
                : "border-transparent text-slate-600 hover:text-slate-900",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="tenant-panel" aria-labelledby={`tenant-tab-${tab}`}>
        {tab === "overview" ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label="Leads"
                value={counts?.leadCount ?? 0}
                hint="Contacts who are not the owner"
              />
              <StatCard label="Bookings" value={counts?.bookingCount ?? 0} hint="All bookings" />
              <StatCard label="Opted out" value={counts?.optedOutCount ?? 0} hint="Opted out of texts" />
              <StatCard
                label="Agents enabled"
                value={enabledAgents}
                hint={`of ${detail.agents.length} registered`}
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-slate-900">Details</h2>
                <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Status</dt>
                    <dd className="mt-1">
                      <Badge tone={tenant.status}>{humanize(tenant.status)}</Badge>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Plan</dt>
                    <dd className="mt-1 text-sm capitalize text-slate-900">{tenant.plan}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Niche</dt>
                    <dd className="mt-1 text-sm capitalize text-slate-900">{tenant.niche.replace(/_/g, " ")}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Timezone</dt>
                    <dd className="mt-1 text-sm text-slate-900">{tenant.timezone}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Config version</dt>
                    <dd className="mt-1 text-sm tabular-nums text-slate-900">{detail.config?.version ?? "none"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Created</dt>
                    <dd className="mt-1 text-sm text-slate-900">{formatDate(tenant.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Updated</dt>
                    <dd className="mt-1 text-sm text-slate-900">{formatDate(tenant.updatedAt)}</dd>
                  </div>
                </dl>
                <p className="mt-5 border-t border-gray-100 pt-4 text-sm text-slate-500">
                  A paused tenant still stores inbound messages, but the engine stops agent replies.
                </p>
              </Card>

              <Card className="p-5">
                <h2 className="text-sm font-semibold text-slate-900">Numbers and owners</h2>
                <div className="mt-4">
                  <p className="text-xs uppercase tracking-wide text-slate-500">Business numbers</p>
                  {detail.numbers.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No number provisioned.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-900">
                      {detail.numbers.map((number) => (
                        <li key={number.id} className="font-mono">
                          {number.e164}
                          <span className="ml-2 font-sans text-xs text-slate-500">{number.purpose}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="mt-5 border-t border-gray-100 pt-4">
                  <p className="text-xs uppercase tracking-wide text-slate-500">Owner mobiles</p>
                  {tenant.ownerMobiles.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-500">No owner mobile on file.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5 text-sm text-slate-900">
                      {tenant.ownerMobiles.map((mobile) => (
                        <li key={mobile} className="font-mono">
                          {mobile}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            </div>
          </div>
        ) : null}

        {tab === "config" ? (
          <ConfigForm
            detail={detail}
            onSaved={(config, version) =>
              setDetail((current) =>
                current
                  ? {
                      ...current,
                      config: { config, version, updatedAt: new Date().toISOString() },
                    }
                  : current,
              )
            }
          />
        ) : null}

        {tab === "agents" ? (
          <AgentsPanel
            tenantId={tenant.id}
            agents={detail.agents}
            onUpdated={(agentId, enabled) =>
              setDetail((current) =>
                current
                  ? {
                      ...current,
                      agents: current.agents.map((agent) =>
                        agent.id === agentId ? { ...agent, enabled } : agent,
                      ),
                    }
                  : current,
              )
            }
          />
        ) : null}

        {tab === "conversations" ? <ConversationsPanel tenantId={tenant.id} /> : null}

        {tab === "instant-reply" ? (
          <InstantReplyPanel
            tenantId={tenant.id}
            agent={detail.agents.find((agent) => agent.id === "instant-reply")}
            onUpdated={(agentId, enabled) =>
              setDetail((current) =>
                current
                  ? {
                      ...current,
                      agents: current.agents.map((agent) =>
                        agent.id === agentId ? { ...agent, enabled } : agent,
                      ),
                    }
                  : current,
              )
            }
          />
        ) : null}

        {tab === "owner" ? <OwnerTextsPanel tenantId={tenant.id} /> : null}
      </div>
    </div>
  );
}
