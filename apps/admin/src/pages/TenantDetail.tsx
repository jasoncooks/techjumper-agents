import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { navigate } from "../router";
import type { Tenant, TenantDetail } from "../types";
import { Badge, Button, Card, ErrorNotice, Loading, PageHeader, cn, formatDate } from "../ui";
import { AgentsPanel } from "./AgentsPanel";
import { ConfigForm } from "./ConfigForm";
import { ConversationsPanel } from "./ConversationsPanel";
import { OwnerTextsPanel } from "./OwnerTextsPanel";

type Tab = "overview" | "config" | "agents" | "conversations" | "owner";

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "config", label: "Config" },
  { id: "agents", label: "Agents" },
  { id: "conversations", label: "Conversations" },
  { id: "owner", label: "Owner texts" },
];

export function TenantDetailPage({ tenantId }: { tenantId: string }) {
  const [detail, setDetail] = useState<TenantDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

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

  if (error) {
    return (
      <>
        <PageHeader title="Tenant" actions={<Button variant="secondary" onClick={() => navigate("tenants")}>Back</Button>} />
        <ErrorNotice message={error} />
      </>
    );
  }

  if (!detail) return <Loading label="Loading tenant" />;

  const tenant = detail.tenant;
  const enabledAgents = detail.agents.filter((agent) => agent.enabled).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title={tenant.businessName}
        subtitle={`${tenant.slug} · ${tenant.niche.replace(/_/g, " ")} · ${tenant.timezone}`}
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

      <div className="flex flex-wrap gap-1 border-b border-gray-200">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === item.id
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-600 hover:text-slate-900",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900">Status</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Badge tone={tenant.status}>{tenant.status}</Badge>
              <span className="text-sm text-slate-600">Plan: {tenant.plan}</span>
            </div>
            <p className="mt-3 text-sm text-slate-600">
              A paused tenant still stores inbound messages but the engine stops agent replies.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Niche</dt>
                <dd className="mt-0.5 capitalize text-slate-900">{tenant.niche.replace(/_/g, " ")}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Timezone</dt>
                <dd className="mt-0.5 text-slate-900">{tenant.timezone}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Config version</dt>
                <dd className="mt-0.5 text-slate-900">{detail.config?.version ?? "none"}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Agents enabled</dt>
                <dd className="mt-0.5 text-slate-900">
                  {enabledAgents} of {detail.agents.length}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Created</dt>
                <dd className="mt-0.5 text-slate-900">{formatDate(tenant.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-slate-500">Config updated</dt>
                <dd className="mt-0.5 text-slate-900">
                  {detail.config ? formatDate(detail.config.updatedAt) : "none"}
                </dd>
              </div>
            </dl>
          </Card>

          <Card className="p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900">Numbers and owners</h2>
            <div className="mt-3">
              <p className="text-xs uppercase tracking-wide text-slate-500">Business numbers</p>
              {detail.numbers.length === 0 ? (
                <p className="mt-1 text-sm text-slate-600">No number provisioned.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-sm text-slate-900">
                  {detail.numbers.map((number) => (
                    <li key={number.id} className="font-mono">
                      {number.e164}
                      <span className="ml-2 font-sans text-xs text-slate-500">{number.purpose}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-4">
              <p className="text-xs uppercase tracking-wide text-slate-500">Owner mobiles</p>
              {tenant.ownerMobiles.length === 0 ? (
                <p className="mt-1 text-sm text-slate-600">No owner mobile on file.</p>
              ) : (
                <ul className="mt-1 space-y-1 text-sm text-slate-900">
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
                    agents: current.agents.map((agent) => (agent.id === agentId ? { ...agent, enabled } : agent)),
                  }
                : current,
            )
          }
        />
      ) : null}

      {tab === "conversations" ? <ConversationsPanel tenantId={tenant.id} /> : null}

      {tab === "owner" ? <OwnerTextsPanel tenantId={tenant.id} /> : null}
    </div>
  );
}
