import type { EmailProvider, EmailSource, InboundEmail, SyncState } from "../types.js";
import { htmlToText } from "../text.js";

export interface ImapProviderConfig {
  provider: Extract<EmailProvider, "yahoo" | "aol" | "icloud">;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  startTls?: boolean;
}

export const IMAP_PROVIDER_CONFIGS: Record<"yahoo" | "aol" | "icloud", ImapProviderConfig> = {
  yahoo: {
    provider: "yahoo",
    imapHost: "imap.mail.yahoo.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.mail.yahoo.com",
    smtpPort: 465,
    smtpSecure: true,
  },
  aol: {
    provider: "aol",
    imapHost: "imap.aol.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.mail.aol.com",
    smtpPort: 465,
    smtpSecure: true,
  },
  icloud: {
    provider: "icloud",
    imapHost: "imap.mail.me.com",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "smtp.mail.me.com",
    smtpPort: 587,
    smtpSecure: false,
    startTls: true,
  },
};

export interface ImapEmailSourceOptions {
  provider: Extract<EmailProvider, "yahoo" | "aol" | "icloud">;
  username: string;
  password: string;
  config?: ImapProviderConfig;
}

export interface ParsedMailLike {
  messageId?: string;
  from?: { value?: Array<{ address?: string; name?: string }>; text?: string };
  replyTo?: { value?: Array<{ address?: string; name?: string }> } | string;
  to?: { value?: Array<{ address?: string; name?: string }>; text?: string } | string;
  subject?: string;
  text?: string;
  html?: string | false;
  date?: Date;
  headers?: Map<string, unknown>;
}

function addresses(value: ParsedMailLike["from"] | ParsedMailLike["to"] | ParsedMailLike["replyTo"]): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value.toLowerCase()];
  const list = (value as { value?: Array<{ address?: string }> }).value ?? [];
  return list.map((entry) => (entry.address ?? "").toLowerCase()).filter(Boolean);
}

function headerValue(mail: ParsedMailLike, name: string): string | undefined {
  const value = mail.headers?.get(name);
  if (typeof value === "string") return value;
  return undefined;
}

export function mapParsedMail(mail: ParsedMailLike, provider: EmailProvider): InboundEmail {
  const fromList = mail.from?.value ?? [];
  const from = {
    email: (fromList[0]?.address ?? addresses(mail.from)[0] ?? "").toLowerCase(),
    ...(fromList[0]?.name ? { name: fromList[0].name } : {}),
  };
  const replyTo = addresses(mail.replyTo)[0];
  const text = mail.text ?? (typeof mail.html === "string" ? htmlToText(mail.html) : "");
  return {
    externalId: mail.messageId ?? `${provider}-${mail.date?.getTime() ?? Date.now()}`,
    messageIdHeader: mail.messageId,
    from,
    ...(replyTo ? { replyTo } : {}),
    to: addresses(mail.to),
    subject: mail.subject ?? "",
    text,
    receivedAt: mail.date ?? new Date(),
    headers: {
      ...(headerValue(mail, "references") ? { references: headerValue(mail, "references") as string } : {}),
    },
  };
}

export class ImapEmailSource implements EmailSource {
  readonly provider: Extract<EmailProvider, "yahoo" | "aol" | "icloud">;
  readonly capabilities = { read: true, send: true };
  private readonly username: string;
  private readonly password: string;
  private readonly config: ImapProviderConfig;

  constructor(options: ImapEmailSourceOptions) {
    this.provider = options.provider;
    this.username = options.username;
    this.password = options.password;
    this.config = options.config ?? IMAP_PROVIDER_CONFIGS[options.provider];
  }

  async fetchNew(state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }> {
    const { ImapFlow } = await import("imapflow");
    const { simpleParser } = await import("mailparser");
    const client = new ImapFlow({
      host: this.config.imapHost,
      port: this.config.imapPort,
      secure: this.config.imapSecure,
      auth: { user: this.username, pass: this.password },
      logger: false,
    });
    const lastUid = typeof state.lastUid === "number" ? state.lastUid : 0;
    const emails: InboundEmail[] = [];
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        const exists = typeof client.mailbox === "object" && client.mailbox ? client.mailbox.exists : 0;
        if (exists > 0) {
          const range = lastUid > 0 ? `${lastUid + 1}:*` : "1:*";
          for await (const message of client.fetch(range, { uid: true, source: true }, { uid: lastUid > 0 })) {
            if (!message.source) continue;
            const parsed = (await simpleParser(message.source)) as ParsedMailLike;
            emails.push(mapParsedMail(parsed, this.provider));
          }
        }
        const updatedLastUid = typeof client.mailbox === "object" && client.mailbox ? client.mailbox.uidNext - 1 : lastUid;
        emails.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
        return { emails: emails.slice(0, 50), state: { ...state, lastUid: Math.max(lastUid, updatedLastUid) } };
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }
  }

  async sendReply(input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string;
    threadId?: string;
  }): Promise<{ id: string }> {
    const nodemailer = await import("nodemailer");
    const transporter = nodemailer.createTransport({
      host: this.config.smtpHost,
      port: this.config.smtpPort,
      secure: this.config.smtpSecure,
      auth: { user: this.username, pass: this.password },
      ...(this.config.startTls ? { requireTLS: true } : {}),
    });
    const info = await transporter.sendMail({
      from: this.username,
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.inReplyTo ? { inReplyTo: input.inReplyTo, references: input.inReplyTo } : {}),
    });
    return { id: info.messageId ?? `imap-${Date.now()}` };
  }
}
