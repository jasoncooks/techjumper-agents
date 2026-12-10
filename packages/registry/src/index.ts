import type { AgentDefinition } from "@tj/core";
import { intakeAgent } from "@tj/agent-intake";
import { qualifyAgent } from "@tj/agent-qualify";
import { bookingAgent } from "@tj/agent-booking";
import { followUpAgent } from "@tj/agent-follow-up";
import { estimateRecoveryAgent } from "@tj/agent-estimate-recovery";
import { instantReplyAgent } from "@tj/agent-instant-reply";

const agents: AgentDefinition[] = [
  intakeAgent,
  qualifyAgent,
  bookingAgent,
  followUpAgent,
  estimateRecoveryAgent,
  instantReplyAgent,
];

const byId = new Map<string, AgentDefinition>(agents.map((agent) => [agent.manifest.id, agent]));

export const registry = {
  list(): AgentDefinition[] {
    return [...agents];
  },
  get(id: string): AgentDefinition | undefined {
    return byId.get(id);
  },
  manifests() {
    return agents.map((agent) => agent.manifest);
  },
};

export function listAgents(): AgentDefinition[] {
  return registry.list();
}

export function getAgent(id: string): AgentDefinition | undefined {
  return registry.get(id);
}

export const agentPipeline = ["intake", "qualify", "booking"];

export default registry;
