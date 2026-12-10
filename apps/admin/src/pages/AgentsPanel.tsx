import { useState } from "react";
import { api } from "../api";
import type { AgentView } from "../types";
import { Badge, Card, ErrorNotice } from "../ui";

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
        {agents.map((agent) => (
          <Card key={agent.id} className="flex flex-col p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">{agent.name}</h2>
                  <span className="text-xs text-slate-500">v{agent.version}</span>
                  {agent.stub ? <Badge tone="stub">stub</Badge> : null}
                </div>
                <p className="mt-1 text-xs text-slate-500">{agent.id}</p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={agent.enabled}
                  disabled={busyId === agent.id}
                  onChange={() => void toggle(agent)}
                  className="h-4 w-4 rounded border-gray-300 accent-indigo-600 focus:ring-indigo-600"
                />
                {agent.enabled ? "Enabled" : "Off"}
              </label>
            </div>

            <p className="mt-3 flex-1 text-sm text-slate-600">{agent.description}</p>

            <div className="mt-4 space-y-2 border-t border-gray-100 pt-3 text-xs text-slate-500">
              <div>
                <span className="font-medium text-slate-600">Channels: </span>
                {agent.channels.join(", ") || "none"}
              </div>
              <div>
                <span className="font-medium text-slate-600">Tools: </span>
                {agent.requiredTools.join(", ") || "none"}
              </div>
              <div>
                <span className="font-medium text-slate-600">Prompt: </span>
                {agent.promptVersion ?? "current"}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
