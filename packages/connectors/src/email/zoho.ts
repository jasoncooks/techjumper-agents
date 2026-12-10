import type { EmailSource, InboundEmail, SyncState } from "../types.js";
import { htmlToText } from "../text.js";

export const ZOHO_API_BASE = "https://mail.zoho.com/api";

export function buildZohoAccountsUrl(accountsDomain = "accounts.zoho.com"): string {
  return `https://${accountsDomain}/oauth/userinfo`;
}

export function buildZohoMessagesUrl(input: {
  accountId: string;
  folderId?: string;
  since?: Date;
  limit?: number;
  apiBase?: string;
}): string {
  const apiBase = input.apiBase ?? ZOHO_API_BASE;
  const params = new URLSearchParams();
  params.set("folderId", input.folderId ?? "inbox");
  params.set("limit", String(Math.min(50, Math.max(1, input.limit ?? 50))));
  if (input.since) params.set("receivedTime", input.since.toISOString());
  return `${apiBase}/accounts/${encodeURIComponent(input.accountId)}/messages/view?${params.toString()}`;
}

export function buildZohoContentUrl(input: { accountId: string; messageId: string; apiBase?: string }): string {
  const apiBase = input.apiBase ?? ZOHO_API_BASE;
  return `${apiBase}/accounts/${encodeURIComponent(input.accountId)}/messages/${encodeURIComponent(input.messageId)}/content`;
}

export function buildZohoSendUrl(input: { accountId: string; apiBase?: string }): string {
  const apiBase = input.apiBase ?? ZOHO_API_BASE;
  return `${apiBase}/accounts/${encodeURIComponent(input.accountId)}/messages`;
}

export interface ZohoRawMessage {
  messageId?: string;
  msgId?: string;
  threadId?: string;
  subject?: string;
  fromAddress?: string;
  senderName?: string;
  replyTo?: string;
  toAddress?: string;
  receivedTime?: string;
  summary?: string;
}

export function mapZohoMessage(raw: ZohoRawMessage, content?: string): InboundEmail {
  const fromEmail = (raw.fromAddress ?? "").toLowerCase();
  return {
    externalId: raw.messageId ?? raw.msgId ?? `zoho-${Date.now()}`,
    threadId: raw.threadId,
    from: { email: fromEmail, ...(raw.senderName ? { name: raw.senderName } : {}) },
    ...(raw.replyTo ? { replyTo: raw.replyTo.toLowerCase() } : {}),
    to: (raw.toAddress ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
    subject: raw.subject ?? "",
    text: content ? htmlToText(content) : raw.summary ?? "",
    receivedAt: raw.receivedTime ? new Date(Number(raw.receivedTime) || raw.receivedTime) : new Date(),
  };
}

export interface ZohoEmailSourceOptions {
  accessToken: string;
  accountId: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  from?: string;
}

export class ZohoEmailSource implements EmailSource {
  readonly provider = "zoho" as const;
  readonly capabilities = { read: true, send: true };
  private readonly accessToken: string;
  private readonly accountId: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly from?: string;

  constructor(options: ZohoEmailSourceOptions) {
    this.accessToken = options.accessToken;
    this.accountId = options.accountId;
    this.apiBase = options.apiBase ?? ZOHO_API_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.from = options.from;
  }

  private headers(json = false): Record<string, string> {
    return {
      authorization: `Zoho-oauthtoken ${this.accessToken}`,
      accept: "application/json",
      ...(json ? { "content-type": "application/json" } : {}),
    };
  }

  async fetchNew(state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }> {
    const since = typeof state.cursor === "string" ? new Date(state.cursor) : undefined;
    const response = await this.fetchImpl(
      buildZohoMessagesUrl({ accountId: this.accountId, since, apiBase: this.apiBase }),
      { headers: this.headers() },
    );
    if (!response.ok) throw new Error(`zoho messages failed: ${response.status}`);
    const json = (await response.json()) as { data?: ZohoRawMessage[] };
    const emails: InboundEmail[] = [];
    for (const raw of (json.data ?? []).slice(0, 50)) {
      const messageId = raw.messageId ?? raw.msgId;
      let content: string | undefined;
      if (messageId) {
        const contentResponse = await this.fetchImpl(
          buildZohoContentUrl({ accountId: this.accountId, messageId, apiBase: this.apiBase }),
          { headers: this.headers() },
        );
        if (contentResponse.ok) {
          const contentJson = (await contentResponse.json()) as { data?: { content?: string } };
          content = contentJson.data?.content;
        }
      }
      emails.push(mapZohoMessage(raw, content));
    }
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
    const response = await this.fetchImpl(buildZohoSendUrl({ accountId: this.accountId, apiBase: this.apiBase }), {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify({
        fromAddress: this.from,
        toAddress: input.to,
        subject: input.subject,
        content: input.text,
        mailFormat: "plaintext",
      }),
    });
    if (!response.ok) throw new Error(`zoho send failed: ${response.status}`);
    const json = (await response.json()) as { data?: { messageId?: string } };
    return { id: json.data?.messageId ?? `zoho-${Date.now()}` };
  }
}
