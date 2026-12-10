import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { AgentCatalogEntry } from "../types";
import { Badge, Button, Card, EmptyState, ErrorNotice, Loading, PageHeader } from "../ui";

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
        actions={<Button variant="secondary" onClick={() => void load()}>Refresh</Button>}
      />
      {error ? <ErrorNotice message={error} /> : null}
      {!agents && !error ? <Loading label="Loading agents" /> : null}
      {agents ? (
        agents.length === 0 ? (
          <Card>
            <EmptyState title="No agents registered" />
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {agents.map((agent) => (
              <Card key={agent.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">{agent.name}</h2>
                  <span className="text-xs text-slate-500">v{agent.version}</span>
                  {agent.stub ? <Badge tone="stub">stub</Badge> : null}
                </div>
                <p className="mt-1 font-mono text-xs text-slate-500">{agent.id}</p>
                <p className="mt-3 text-sm text-slate-600">{agent.description}</p>

                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-gray-100 pt-3 text-xs">
                  <div>
                    <dt className="uppercase tracking-wide text-slate-500">Channels</dt>
                    <dd className="mt-0.5 text-slate-700">{agent.channels.join(", ") || "none"}</dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-wide text-slate-500">Current prompt</dt>
                    <dd className="mt-0.5 text-slate-700">{agent.currentPromptVersion}</dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-wide text-slate-500">Prompt versions</dt>
                    <dd className="mt-0.5 text-slate-700">{agent.promptVersions.join(", ") || "none"}</dd>
                  </div>
                  <div>
                    <dt className="uppercase tracking-wide text-slate-500">Required tools</dt>
                    <dd className="mt-0.5 text-slate-700">{agent.requiredTools.join(", ") || "none"}</dd>
                  </div>
                </dl>

                {typeof agent.defaultSettings === "object" &&
                agent.defaultSettings !== null &&
                Object.keys(agent.defaultSettings).length > 0 ? (
                  <div className="mt-3">
                    <p className="text-xs uppercase tracking-wide text-slate-500">Default settings</p>
                    <pre className="mt-1 overflow-x-auto rounded-md border border-gray-200 bg-gray-50 p-2 text-xs text-slate-600">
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
