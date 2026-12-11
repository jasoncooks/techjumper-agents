import type { EmailSource, InboundEmail, SyncState } from "../types.js";
import { htmlToText } from "../text.js";

export const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";

export interface GmailListOptions {
  userId?: string;
  query?: string;
  maxResults?: number;
  pageToken?: string;
}

export function buildGmailListUrl(options: GmailListOptions = {}, baseUrl = GMAIL_API_BASE): string {
  const userId = encodeURIComponent(options.userId ?? "me");
  const params = new URLSearchParams();
  params.set("q", options.query ?? "in:inbox newer_than:2d -from:me");
  params.set("maxResults", String(Math.min(50, Math.max(1, options.maxResults ?? 50))));
  if (options.pageToken) params.set("pageToken", options.pageToken);
  return `${baseUrl}/users/${userId}/messages?${params.toString()}`;
}

export function buildGmailGetUrl(id: string, options: { userId?: string; format?: string } = {}, baseUrl = GMAIL_API_BASE): string {
  const userId = encodeURIComponent(options.userId ?? "me");
  return `${baseUrl}/users/${userId}/messages/${encodeURIComponent(id)}?format=${options.format ?? "full"}`;
}

export function buildGmailSendUrl(options: { userId?: string } = {}, baseUrl = GMAIL_API_BASE): string {
  return `${baseUrl}/users/${encodeURIComponent(options.userId ?? "me")}/messages/send`;
}

export function decodeBase64Url(value: string): string {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

export function encodeBase64Url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
  headers?: Array<{ name?: string; value?: string }>;
  filename?: string;
}

export function gmailHeader(message: { payload?: GmailPart }, name: string): string | undefined {
  const headers = message.payload?.headers ?? [];
  return headers.find((header) => (header.name ?? "").toLowerCase() === name.toLowerCase())?.value;
}

export function extractGmailBody(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.body?.data) {
    const text = decodeBase64Url(part.body.data);
    if ((part.mimeType ?? "").includes("html")) return htmlToText(text);
    return text;
  }
  for (const child of part.parts ?? []) {
    if ((child.mimeType ?? "").startsWith("text/")) {
      const text = extractGmailBody(child);
      if (text) return text;
    }
  }
  for (const child of part.parts ?? []) {
    const text = extractGmailBody(child);
    if (text) return text;
  }
  return "";
}

export function parseAddress(value: string | undefined): { email: string; name?: string } {
  const raw = (value ?? "").trim();
  const angled = raw.match(/^(.*?)<([^>]+)>$/);
  if (angled) {
    const name = angled[1]?.trim().replace(/^"|"$/g, "");
    return { email: (angled[2] ?? "").trim().toLowerCase(), ...(name ? { name } : {}) };
  }
  return { email: raw.toLowerCase() };
}

export function mapGmailMessage(message: {
  id: string;
  threadId?: string;
  internalDate?: string;
  payload?: GmailPart;
  snippet?: string;
}): InboundEmail {
  const from = parseAddress(gmailHeader(message, "From"));
  const replyTo = gmailHeader(message, "Reply-To");
  const to = (gmailHeader(message, "To") ?? "")
    .split(",")
    .map((value) => parseAddress(value).email)
    .filter(Boolean);
  const text = extractGmailBody(message.payload) || message.snippet || "";
  const receivedAt = message.internalDate ? new Date(Number(message.internalDate)) : new Date();
  return {
    externalId: message.id,
    threadId: message.threadId,
    messageIdHeader: gmailHeader(message, "Message-ID"),
    from,
    ...(replyTo ? { replyTo: parseAddress(replyTo).email } : {}),
    to,
    subject: gmailHeader(message, "Subject") ?? "",
    text,
    receivedAt,
    headers: Object.fromEntries(
      (message.payload?.headers ?? [])
        .filter((header) => header.name && header.value)
        .map((header) => [String(header.name).toLowerCase(), String(header.value)]),
    ),
  };
}

export function buildGmailRawMessage(input: {
  to: string;
  subject: string;
  text: string;
  from?: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const headers = [
    input.from ? `From: ${input.from}` : null,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    input.inReplyTo ? `In-Reply-To: ${input.inReplyTo}` : null,
    input.references ? `References: ${input.references}` : null,
  ].filter(Boolean);
  const raw = `${headers.join("\r\n")}\r\n\r\n${input.text.replace(/\n/g, "\r\n")}`;
  return encodeBase64Url(raw);
}

export interface GmailEmailSourceOptions {
  accessToken: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  from?: string;
}

export class GmailEmailSource implements EmailSource {
  readonly provider = "gmail" as const;
  readonly capabilities = { read: true, send: true };
  private readonly accessToken: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly from?: string;

  constructor(options: GmailEmailSourceOptions) {
    this.accessToken = options.accessToken;
    this.baseUrl = options.baseUrl ?? GMAIL_API_BASE;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.from = options.from;
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.accessToken}`, "content-type": "application/json" };
  }

  async fetchNew(state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }> {
    const since = typeof state.cursor === "string" ? new Date(state.cursor) : null;
    const query = since && !Number.isNaN(since.getTime())
      ? `in:inbox after:${Math.floor(since.getTime() / 1000)} -from:me`
      : "in:inbox newer_than:2d -from:me";
    const listResponse = await this.fetchImpl(buildGmailListUrl({ query }, this.baseUrl), { headers: this.headers() });
    if (!listResponse.ok) throw new Error(`gmail list failed: ${listResponse.status}`);
    const list = (await listResponse.json()) as { messages?: Array<{ id: string }> };
    const ids = (list.messages ?? []).slice(0, 50).map((message) => message.id);
    const emails: InboundEmail[] = [];
    for (const id of ids) {
      const response = await this.fetchImpl(buildGmailGetUrl(id, {}, this.baseUrl), { headers: this.headers() });
      if (!response.ok) continue;
      const json = (await response.json()) as Parameters<typeof mapGmailMessage>[0];
      emails.push(mapGmailMessage(json));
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
    const raw = buildGmailRawMessage({ to: input.to, subject: input.subject, text: input.text, from: this.from, inReplyTo: input.inReplyTo });
    const response = await this.fetchImpl(buildGmailSendUrl({}, this.baseUrl), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ raw, ...(input.threadId ? { threadId: input.threadId } : {}) }),
    });
    if (!response.ok) throw new Error(`gmail send failed: ${response.status}`);
    const json = (await response.json()) as { id?: string };
    return { id: json.id ?? "unknown" };
  }
}
