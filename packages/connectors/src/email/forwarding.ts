import type { InboundEmail } from "../types.js";
import { contentHashForEmail } from "./mock.js";

export type InboundAdapter = "generic" | "postmark" | "mailgun" | "raw";

function toArray(value: unknown): string[] {
  const values = Array.isArray(value) ? value.map((item) => String(item)) : typeof value === "string" ? [value] : [];
  return values
    .flatMap((item) => item.split(/[;,]/))
    .map((item) => item.trim())
    .filter(Boolean);
}

function emailAddress(value: string | undefined): string {
  const raw = (value ?? "").trim();
  const angled = raw.match(/<([^>]+)>/);
  return (angled?.[1] ?? raw).trim().toLowerCase();
}

function nameFromAddress(value: string | undefined): string | undefined {
  const raw = (value ?? "").trim();
  const angled = raw.match(/^(.*?)<[^>]+>$/);
  if (!angled) return undefined;
  const name = angled[1]?.trim().replace(/^"|"$/g, "");
  return name || undefined;
}

function baseEmail(input: {
  externalId?: string;
  threadId?: string;
  messageIdHeader?: string;
  from: string;
  fromName?: string;
  replyTo?: string;
  to: string[];
  subject?: string;
  text?: string;
  receivedAt?: Date;
  headers?: Record<string, string>;
}): InboundEmail {
  const email: InboundEmail = {
    externalId: input.externalId ?? (input.messageIdHeader || `inbound-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.messageIdHeader ? { messageIdHeader: input.messageIdHeader } : {}),
    from: { email: input.from.toLowerCase(), ...(input.fromName ? { name: input.fromName } : {}) },
    ...(input.replyTo ? { replyTo: input.replyTo.toLowerCase() } : {}),
    to: input.to.map((value) => emailAddress(value)).filter(Boolean),
    subject: input.subject ?? "",
    text: input.text ?? "",
    receivedAt: input.receivedAt ?? new Date(),
    ...(input.headers ? { headers: input.headers } : {}),
  };
  if (!email.externalId) email.externalId = contentHashForEmail(email);
  return email;
}

export function parseGenericInbound(body: unknown): InboundEmail {
  const data = (body ?? {}) as Record<string, unknown>;
  const headers = data.headers && typeof data.headers === "object" && !Array.isArray(data.headers)
    ? Object.fromEntries(Object.entries(data.headers as Record<string, unknown>).map(([key, value]) => [key.toLowerCase(), String(value)]))
    : undefined;
  const from = String(data.from ?? data.fromEmail ?? "");
  const text = String(data.text ?? data.body ?? data.plain ?? "");
  return baseEmail({
    externalId: typeof data.messageId === "string" ? data.messageId : typeof data.externalId === "string" ? data.externalId : undefined,
    threadId: typeof data.threadId === "string" ? data.threadId : undefined,
    messageIdHeader: typeof data.messageId === "string" ? data.messageId : undefined,
    from: emailAddress(from),
    fromName: typeof data.fromName === "string" ? data.fromName : nameFromAddress(from),
    replyTo: typeof data.replyTo === "string" ? emailAddress(data.replyTo) : undefined,
    to: toArray(data.to ?? data.recipient),
    subject: typeof data.subject === "string" ? data.subject : "",
    text,
    receivedAt: typeof data.receivedAt === "string" ? new Date(data.receivedAt) : undefined,
    headers,
  });
}

export function parsePostmarkInbound(body: unknown): InboundEmail {
  const data = (body ?? {}) as Record<string, unknown>;
  const headerList = Array.isArray(data.Headers) ? (data.Headers as Array<{ Name?: string; Value?: string }>) : [];
  const headers = Object.fromEntries(
    headerList
      .filter((header) => header.Name && header.Value)
      .map((header) => [String(header.Name).toLowerCase(), String(header.Value)]),
  );
  const from = String(data.From ?? data.FromFull?.toString() ?? "");
  return baseEmail({
    externalId: typeof data.MessageID === "string" ? data.MessageID : undefined,
    threadId: typeof data.ThreadID === "string" ? data.ThreadID : undefined,
    messageIdHeader: typeof data.MessageID === "string" ? data.MessageID : undefined,
    from: emailAddress(from),
    fromName: typeof data.FromName === "string" ? data.FromName : nameFromAddress(from),
    replyTo: typeof data.ReplyTo === "string" ? emailAddress(data.ReplyTo) : undefined,
    to: toArray(data.To ?? data.OriginalRecipient),
    subject: typeof data.Subject === "string" ? data.Subject : "",
    text: String(data.TextBody ?? data.StrippedTextReply ?? ""),
    receivedAt: typeof data.Date === "string" ? new Date(data.Date) : undefined,
    headers,
  });
}

export function parseMailgunInbound(body: unknown): InboundEmail {
  const data = (body ?? {}) as Record<string, unknown>;
  const get = (key: string) => (typeof data[key] === "string" ? (data[key] as string) : undefined);
  const from = get("from") ?? get("sender") ?? "";
  const recipient = get("recipient");
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("X-") && typeof value === "string") headers[key.toLowerCase()] = value;
  }
  return baseEmail({
    externalId: get("Message-Id"),
    threadId: get("X-Mailgun-Sid"),
    messageIdHeader: get("Message-Id"),
    from: emailAddress(get("sender") ?? from),
    fromName: nameFromAddress(from),
    replyTo: get("Reply-To") ? emailAddress(get("Reply-To")) : undefined,
    to: toArray(recipient ?? get("To")),
    subject: get("subject") ?? "",
    text: get("body-plain") ?? get("stripped-text") ?? "",
    receivedAt: get("timestamp") ? new Date(Number(get("timestamp")) * 1000) : undefined,
    headers,
  });
}

export async function parseRawMime(raw: Buffer | string, fallbackTo: string[] = []): Promise<InboundEmail> {
  const { simpleParser } = await import("mailparser");
  const parsed = await simpleParser(typeof raw === "string" ? Buffer.from(raw) : raw);
  const fromList = parsed.from?.value ?? [];
  const from = {
    email: (fromList[0]?.address ?? "").toLowerCase(),
    ...(fromList[0]?.name ? { name: fromList[0].name } : {}),
  };
  const to = (parsed.to && "value" in parsed.to ? parsed.to.value.map((entry) => entry.address ?? "") : fallbackTo)
    .map((value) => value.toLowerCase())
    .filter(Boolean);
  const email: InboundEmail = {
    externalId: parsed.messageId ?? `raw-${Date.now()}`,
    messageIdHeader: parsed.messageId,
    from,
    ...(parsed.replyTo && "value" in parsed.replyTo && parsed.replyTo.value[0]?.address
      ? { replyTo: parsed.replyTo.value[0].address.toLowerCase() }
      : {}),
    to,
    subject: parsed.subject ?? "",
    text: parsed.text ?? (typeof parsed.html === "string" ? parsed.html.replace(/<[^>]+>/g, " ") : ""),
    receivedAt: parsed.date ?? new Date(),
  };
  return email;
}

export function detectAdapter(provider: string | undefined, body: unknown): InboundAdapter {
  const normalized = (provider ?? "").toLowerCase();
  if (normalized === "postmark" || normalized === "mailgun" || normalized === "generic" || normalized === "raw") {
    return normalized;
  }
  const data = (body ?? {}) as Record<string, unknown>;
  if (typeof data.TextBody === "string" || typeof data.MessageID === "string") return "postmark";
  if (typeof data["body-plain"] === "string" || typeof data.sender === "string") return "mailgun";
  return "generic";
}

export async function parseInboundEmail(
  body: unknown,
  adapter: InboundAdapter,
  fallbackTo: string[] = [],
): Promise<InboundEmail> {
  if (adapter === "postmark") return parsePostmarkInbound(body);
  if (adapter === "mailgun") return parseMailgunInbound(body);
  if (adapter === "raw") return parseRawMime(body as Buffer | string, fallbackTo);
  return parseGenericInbound(body);
}
