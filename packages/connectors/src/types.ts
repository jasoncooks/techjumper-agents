import type { Hours } from "@tj/core";

export type EmailProvider = "gmail" | "outlook" | "yahoo" | "aol" | "zoho" | "icloud" | "forwarding";

export type CalendarProvider = "google" | "outlook" | "calendly" | "none";

export type TenantHours = Hours;

export interface SyncState {
  cursor?: string | null;
  lastUid?: number | null;
  [key: string]: unknown;
}

export interface InboundEmail {
  externalId: string;
  threadId?: string;
  messageIdHeader?: string;
  from: { email: string; name?: string };
  replyTo?: string;
  to: string[];
  subject: string;
  text: string;
  receivedAt: Date;
  headers?: Record<string, string>;
}

export interface SentEmail {
  id: string;
  to: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  threadId?: string;
  sentAt: Date;
}

export interface EmailSource {
  provider: EmailProvider;
  capabilities: { read: boolean; send: boolean };
  fetchNew(state: SyncState): Promise<{ emails: InboundEmail[]; state: SyncState }>;
  sendReply?(input: {
    to: string;
    subject: string;
    text: string;
    inReplyTo?: string;
    threadId?: string;
  }): Promise<{ id: string }>;
}

export interface Slot {
  start: Date;
  end: Date;
}

export interface CalendarSource {
  provider: CalendarProvider;
  capabilities: { availability: boolean; createEvents: boolean };
  getOpenSlots(input: {
    from: Date;
    to: Date;
    slotMinutes: number;
    timezone: string;
    hours: TenantHours;
    closedDates: string[];
    max: number;
    now?: Date;
    minLeadMinutes?: number;
  }): Promise<Slot[]>;
  createEvent?(input: {
    start: Date;
    end: Date;
    summary: string;
    description: string;
    attendeeEmail?: string;
    timezone: string;
  }): Promise<{ eventId: string; htmlLink?: string }>;
  bookingLink?: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
}

export type EmailCredential =
  | { kind: "oauth"; tokens: OAuthTokens }
  | { kind: "imap"; username: string; password: string }
  | { kind: "calendly"; token?: string; bookingLink?: string };
