import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AgentCatalogEntry } from "../types";
import { Badge, Button, Card, CardSkeleton, EmptyState, ErrorNotice, PageHeader, humanize } from "../ui";

function AgentsIcon() {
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
      <rect x="4" y="7" width="16" height="12" rx="2" />
      <path d="M9 12h.5M14.5 12h.5M9 16h6M12 7V3M9 3h6" />
    </svg>
  );
}

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return <span className="text-xs text-slate-400">None</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((item) => (
        <span
          key={item}
          className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
        >
          {humanize(item)}
        </span>
      ))}
    </span>
  );
}

export function AgentsPage() {
  const [agents, setAgents] = useState<AgentCatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setAgents(await api.listAgentCatalog());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the agent catalog.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHeader
        title="Agents"
        subtitle="The catalog registered in the platform."
        actions={
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        }
      />
      {error ? <ErrorNotice message={error} /> : null}
      {!agents && !error ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <CardSkeleton lines={5} />
          <CardSkeleton lines={5} />
          <CardSkeleton lines={5} />
          <CardSkeleton lines={5} />
        </div>
      ) : null}
      {agents ? (
        agents.length === 0 ? (
          <Card>
            <EmptyState title="No agents registered" icon={<AgentsIcon />} />
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {agents.map((agent) => (
              <Card key={agent.id} className="flex flex-col p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">{agent.name}</h2>
                  <span className="text-xs text-slate-500">v{agent.version}</span>
                  {agent.stub ? <Badge tone="stub">Stub</Badge> : null}
                </div>
                <p className="mt-0.5 font-mono text-xs text-slate-500">{agent.id}</p>
                <p className="mt-3 flex-1 text-sm text-slate-600">{agent.description}</p>

                <dl className="mt-4 grid gap-3 border-t border-gray-200 pt-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="mb-1 font-medium uppercase tracking-wide text-slate-500">Channels</dt>
                    <dd>
                      <Chips items={agent.channels} />
                    </dd>
                  </div>
                  <div>
                    <dt className="mb-1 font-medium uppercase tracking-wide text-slate-500">Required tools</dt>
                    <dd>
                      <Chips items={agent.requiredTools} />
                    </dd>
                  </div>
                  <div>
                    <dt className="mb-1 font-medium uppercase tracking-wide text-slate-500">Current prompt</dt>
                    <dd className="font-mono text-slate-700">{agent.currentPromptVersion}</dd>
                  </div>
                  <div>
                    <dt className="mb-1 font-medium uppercase tracking-wide text-slate-500">Prompt versions</dt>
                    <dd className="text-slate-700">{agent.promptVersions.join(", ") || "none"}</dd>
                  </div>
                </dl>

                {typeof agent.defaultSettings === "object" &&
                agent.defaultSettings !== null &&
                Object.keys(agent.defaultSettings).length > 0 ? (
                  <div className="mt-4 border-t border-gray-200 pt-3">
                    <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Default settings</p>
                    <pre className="overflow-x-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-slate-600">
                      {JSON.stringify(agent.defaultSettings, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )
      ) : null}
    </>
  );
}
