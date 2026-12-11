import type {
  AgentCatalogEntry,
  ConnectionsResponse,
  ConversationDetail,
  ConversationSummary,
  EventsResponse,
  InboundEmailSample,
  InboundEmailSimulationResult,
  InstantReplySummary,
  OwnerMessage,
  SimulationResult,
  TenantConfig,
  TenantDetail,
  TenantSummary,
} from "./types";

const TOKEN_KEY = "tj_admin_token";
export const UNAUTHORIZED_EVENT = "tj:unauthorized";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(`/api/admin${path}`, { ...options, headers });
  if (response.status === 401) {
    clearToken();
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

export const api = {
  login(password: string): Promise<{ token: string }> {
    return request("/login", { method: "POST", body: JSON.stringify({ password }) });
  },

  listTenants(): Promise<TenantSummary[]> {
    return request("/tenants");
  },

  getTenant(id: string): Promise<TenantDetail> {
    return request(`/tenant/${id}`);
  },

  updateConfig(id: string, config: TenantConfig): Promise<{ config: TenantConfig; version: number }> {
    return request(`/tenant/${id}/config`, {
      method: "PATCH",
      body: JSON.stringify({ config }),
    });
  },

  updateAgent(
    id: string,
    agentId: string,
    patch: { enabled?: boolean; settings?: Record<string, unknown>; promptVersion?: string },
  ): Promise<unknown> {
    return request(`/tenant/${id}/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  setTenantStatus(id: string, status: "pause" | "resume"): Promise<unknown> {
    return request(`/tenant/${id}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    });
  },

  listConversations(id: string): Promise<ConversationSummary[]> {
    return request(`/tenant/${id}/conversations`);
  },

  getConversation(id: string): Promise<ConversationDetail> {
    return request(`/conversations/${id}`);
  },

  listOwnerMessages(id: string): Promise<OwnerMessage[]> {
    return request(`/tenant/${id}/owner-messages`);
  },

  listEvents(level = "error"): Promise<EventsResponse> {
    return request(`/events?level=${encodeURIComponent(level)}`);
  },

  listAgentCatalog(): Promise<AgentCatalogEntry[]> {
    return request("/agents");
  },

  simulate(input: {
    tenantSlug: string;
    kind: "missed_call" | "sms";
    phone?: string;
    body?: string;
    owner?: boolean;
  }): Promise<SimulationResult> {
    return request("/simulate", { method: "POST", body: JSON.stringify(input) });
  },

  getConnections(id: string): Promise<ConnectionsResponse> {
    return request(`/tenant/${id}/connections`);
  },

  disconnectConnection(
    id: string,
    kind: "email" | "calendar",
    provider: string,
  ): Promise<unknown> {
    return request(`/tenant/${id}/connections/${kind}/${encodeURIComponent(provider)}/disconnect`, {
      method: "POST",
    });
  },

  getInstantReplySummary(id: string): Promise<InstantReplySummary> {
    return request(`/tenant/${id}/instant-reply/summary`);
  },

  createConnectLink(id: string): Promise<{ url: string; expiresAt: string }> {
    return request(`/tenant/${id}/connect-link`, { method: "POST" });
  },

  sendConnectLink(id: string): Promise<{ sent: boolean; url: string; expiresAt: string }> {
    return request(`/tenant/${id}/connect-link/send`, { method: "POST" });
  },

  simulateInboundEmail(input: {
    tenantSlug: string;
    sample: InboundEmailSample;
    from?: string;
    fromName?: string;
    subject?: string;
    body?: string;
  }): Promise<InboundEmailSimulationResult> {
    return request("/simulate/inbound-email", { method: "POST", body: JSON.stringify(input) });
  },
};
