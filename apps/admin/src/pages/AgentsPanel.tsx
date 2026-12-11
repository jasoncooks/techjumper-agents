import { useState } from "react";
import { api } from "../api";
import type { AgentView } from "../types";
import { Badge, Card, ErrorNotice, Toggle, cn, humanize } from "../ui";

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

export function AgentsPanel({
  tenantId,
  agents,
  onUpdated,
}: {
  tenantId: string;
  agents: AgentView[];
  onUpdated: (agentId: string, enabled: boolean) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(agent: AgentView) {
    setBusyId(agent.id);
    setError(null);
    try {
      await api.updateAgent(tenantId, agent.id, { enabled: !agent.enabled });
      onUpdated(agent.id, !agent.enabled);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update agent.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <ErrorNotice message={error} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {agents.map((agent) => {
          const inactive = agent.stub && !agent.enabled;
          return (
            <Card
              key={agent.id}
              className={cn("flex min-w-0 flex-col p-5", inactive ? "border-dashed bg-gray-50" : "bg-white")}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className={cn("text-sm font-semibold", inactive ? "text-slate-700" : "text-slate-900")}>
                      {agent.name}
                    </h2>
                    <span className="text-xs text-slate-500">v{agent.version}</span>
                    <span className="text-xs text-slate-500">
                      Prompt: <span className="font-mono text-[11px]">{agent.promptVersion ?? "current"}</span>
                    </span>
                    {agent.stub ? <Badge tone="stub">Stub</Badge> : null}
                  </div>
                  <p className="mt-0.5 break-words font-mono text-xs text-slate-500">{agent.id}</p>
                </div>
                <Toggle
                  checked={agent.enabled}
                  disabled={busyId === agent.id}
                  onChange={() => void toggle(agent)}
                  label={`${agent.name} enabled`}
                />
              </div>

              <p className={cn("mt-3 flex-1 text-sm", inactive ? "text-slate-500" : "text-slate-600")}>
                {agent.description}
              </p>

              <div className="mt-4 grid gap-2 border-t border-gray-200 pt-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="mb-1 font-medium uppercase tracking-wide text-slate-500">Channels</p>
                  <Chips items={agent.channels} />
                </div>
                <div>
                  <p className="mb-1 font-medium uppercase tracking-wide text-slate-500">Tools</p>
                  <Chips items={agent.requiredTools} />
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
