import { createHash, randomUUID } from "node:crypto";
import type { EmailProvider, EmailSource, InboundEmail, SentEmail, SyncState } from "../types.js";

export interface MockEmailSourceOptions {
  provider: EmailProvider;
  fixtures?: InboundEmail[];
  canSend?: boolean;
}

export class MockEmailSource implements EmailSource {
  readonly provider: EmailProvider;
  readonly capabilities: { read: boolean; send: boolean };
  readonly sent: SentEmail[] = [];
  fixtures: InboundEmail[];

  constructor(options: MockEmailSourceOptions) {
    this.provider = options.provider;
    this.fixtures = [...(options.fixtures ?? [])];
    this.capabilities = {
      read: options.provider !== "forwarding",
      send: options.canSend ?? (options.provider !== "forwarding"),
    };
  }

  async fetchNew(_state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }> {
    const emails = [...this.fixtures]
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .slice(0, 50);
    const cursor = emails[0]?.receivedAt.toISOString() ?? null;
    return { emails, state: { cursor } };
  }

  async sendReply(input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string;
    threadId?: string;
  }): Promise<{ id: string }> {
    if (!this.capabilities.send) throw new Error(`${this.provider} mock cannot send email`);
    const id = `mock-email-${randomUUID()}`;
    this.sent.push({
      id,
      to: input.to,
      subject: input.subject,
      text: input.text,
      inReplyTo: input.inReplyTo,
      threadId: input.threadId,
      sentAt: new Date(),
    });
    return { id };
  }

  reset(): void {
    this.sent.length = 0;
    this.fixtures = [];
  }
}

export function contentHashForEmail(email: {
  from: { email: string };
  subject: string;
  text: string;
  receivedAt: Date;
}): string {
  const day = email.receivedAt.toISOString().slice(0, 10);
  const parts = [
    email.from.email.trim().toLowerCase(),
    email.subject.trim().toLowerCase(),
    email.text.trim().slice(0, 500).toLowerCase(),
    day,
  ];
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

export function fixtureForProvider(provider: EmailProvider, index = 0): InboundEmail {
  const now = new Date("2026-01-05T15:00:00.000Z");
  const base: InboundEmail = {
    externalId: `${provider}-fixture-${index}`,
    threadId: `${provider}-thread-${index}`,
    messageIdHeader: `<${provider}-${index}@example.test>`,
    from: { email: `lead${index}@example.test`, name: `Lead ${index}` },
    to: [`owner@example.test`],
    subject: `Fixture request ${index}`,
    text: `Name: Lead ${index}\nPhone: (617) 555-0131\nEmail: lead${index}@example.test\nMessage: My outlet stopped working today`,
    receivedAt: now,
  };
  return { ...base, receivedAt: new Date(now.getTime() - index * 60_000) };
}
