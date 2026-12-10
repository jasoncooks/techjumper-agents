import type { EmailSource, InboundEmail, SyncState } from "../types.js";
import { htmlToText } from "../text.js";

export const GRAPH_API_BASE = "https://graph.microsoft.com/v1.0";

export function buildGraphMessagesUrl(input: { since?: Date; top?: number; baseUrl?: string } = {}): string {
  const baseUrl = input.baseUrl ?? GRAPH_API_BASE;
  const since = (input.since ?? new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)).toISOString();
  const params = new URLSearchParams();
  params.set("$filter", `receivedDateTime ge ${since}`);
  params.set("$orderby", "receivedDateTime desc");
  params.set("$top", String(Math.min(50, Math.max(1, input.top ?? 50))));
  params.set("$select", "id,conversationId,internetMessageId,from,replyTo,toRecipients,subject,bodyPreview,body,receivedDateTime");
  return `${baseUrl}/me/mailFolders/inbox/messages?${params.toString()}`;
}

interface GraphRecipient {
  emailAddress?: { address?: string; name?: string };
}

export function graphAddress(recipient: GraphRecipient | undefined): { email: string; name?: string } {
  const address = recipient?.emailAddress?.address ?? "";
  const name = recipient?.emailAddress?.name;
  return { email: address.toLowerCase(), ...(name ? { name } : {}) };
}

export function mapGraphMessage(message: {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  from?: GraphRecipient;
  replyTo?: GraphRecipient[];
  toRecipients?: GraphRecipient[];
  subject?: string;
  bodyPreview?: string;
  body?: { content?: string; contentType?: string };
  receivedDateTime?: string;
}): InboundEmail {
  const body = message.body?.content ?? "";
  const text =
    (message.body?.contentType ?? "").toLowerCase() === "html" ? htmlToText(body) : body || message.bodyPreview || "";
  const replyTo = message.replyTo?.[0] ? graphAddress(message.replyTo[0]).email : undefined;
  return {
    externalId: message.id,
    threadId: message.conversationId,
    messageIdHeader: message.internetMessageId,
    from: graphAddress(message.from),
    ...(replyTo ? { replyTo } : {}),
    to: (message.toRecipients ?? []).map((recipient) => graphAddress(recipient).email).filter(Boolean),
    subject: message.subject ?? "",
    text,
    receivedAt: message.receivedDateTime ? new Date(message.receivedDateTime) : new Date(),
  };
}

export interface GraphEmailSourceOptions {
  accessToken: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class OutlookEmailSource implements EmailSource {
  readonly provider = "outlook" as const;
  readonly capabilities = { read: true, send: true };
  private readonly accessToken: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GraphEmailSourceOptions) {
    this.accessToken = options.accessToken;
    this.baseUrl = options.baseUrl ?? GRAPH_API_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(json = false): Record<string, string> {
    return {
      authorization: `Bearer ${this.accessToken}`,
      prefer: 'outlook.body-content-type="text"',
      ...(json ? { "content-type": "application/json" } : {}),
    };
  }

  async fetchNew(state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }> {
    const since = typeof state.cursor === "string" ? new Date(state.cursor) : undefined;
    const response = await this.fetchImpl(buildGraphMessagesUrl({ since, baseUrl: this.baseUrl }), {
      headers: this.headers(),
    });
    if (!response.ok) throw new Error(`graph messages failed: ${response.status}`);
    const json = (await response.json()) as { value?: Array<Parameters<typeof mapGraphMessage>[0]> };
    const emails = (json.value ?? []).map(mapGraphMessage).slice(0, 50);
    emails.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
    const cursor = emails[0]?.receivedAt.toISOString() ?? state.cursor ?? null;
    return { emails, state: { ...state, cursor } };
  }

  async sendReply(input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string;
    threadId?: string;
  }): Promise<{ id: string }> {
    const response = await this.fetchImpl(`${this.baseUrl}/me/sendMail`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({
        message: {
          subject: input.subject,
          body: { contentType: "text", content: input.text },
          toRecipients: [{ emailAddress: { address: input.to } }],
        },
        saveToSentItems: true,
      }),
    });
    if (!response.ok) throw new Error(`graph send failed: ${response.status}`);
    return { id: input.threadId ?? `graph-${Date.now()}` };
  }
}
