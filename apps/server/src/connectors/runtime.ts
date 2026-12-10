import {
  CalendlyCalendarSource,
  GmailEmailSource,
  GoogleCalendarSource,
  ImapEmailSource,
  OutlookCalendarSource,
  OutlookEmailSource,
  ZohoEmailSource,
  decryptSecret,
  MockCalendarSource,
  MockEmailSource,
  type CalendarSource,
  type EmailSource,
  type InboundEmail,
  type SentEmail,
} from "@tj/connectors";
import type { CalendarConnectionRow, EmailConnectionRow } from "@tj/db";
import type { ConnectorRuntime } from "../engine/types.js";
import type { Env } from "../env.js";

interface StoredOAuthCredentials {
  kind: "oauth";
  tokens: {
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    scope?: string;
  };
  accountId?: string;
}

interface StoredImapCredentials {
  kind: "imap";
  username: string;
  password: string;
}

type StoredCredentials = StoredOAuthCredentials | StoredImapCredentials;

function parseCredentials(encrypted: string | null): StoredCredentials | null {
  if (!encrypted) return null;
  try {
    return JSON.parse(decryptSecret(encrypted)) as StoredCredentials;
  } catch {
    return null;
  }
}

export class DefaultConnectorRuntime implements ConnectorRuntime {
  private readonly mockEmails = new Map<string, MockEmailSource>();
  private readonly seededMockEmails = new Map<string, InboundEmail[]>();
  private readonly mockCalendars = new Map<string, MockCalendarSource>();
  private readonly seededMockBusy = new Map<string, Array<{ start: Date; end: Date }>>();

  constructor(private readonly env: Env) {}

  private isMock(): boolean {
    return this.env.CONNECTORS_MODE !== "live";
  }

  seedMockEmails(connectionId: string, emails: InboundEmail[]): void {
    this.seededMockEmails.set(connectionId, [...emails]);
    const existing = this.mockEmails.get(connectionId);
    if (existing) existing.fixtures = [...emails];
  }

  sentEmails(connectionId: string): SentEmail[] {
    return this.mockEmails.get(connectionId)?.sent ?? [];
  }

  seedMockCalendarBusy(connectionId: string, busy: Array<{ start: Date; end: Date }>): void {
    this.seededMockBusy.set(connectionId, [...busy]);
    const existing = this.mockCalendars.get(connectionId);
    if (existing) existing.busy.push(...busy);
  }

  emailSource(connection: EmailConnectionRow): EmailSource {
    const credentials = parseCredentials(connection.encryptedCredentials);
    const missingOauth =
      (connection.provider === "gmail" && !this.env.GOOGLE_OAUTH_CLIENT_ID) ||
      (connection.provider === "outlook" && !this.env.MICROSOFT_OAUTH_CLIENT_ID) ||
      (connection.provider === "zoho" && !this.env.ZOHO_OAUTH_CLIENT_ID);
    const mock = this.isMock() || (connection.provider !== "forwarding" && !credentials) || missingOauth;

    if (mock) {
      let source = this.mockEmails.get(connection.id);
      if (!source) {
        source = new MockEmailSource({
          provider: connection.provider,
          fixtures: this.seededMockEmails.get(connection.id) ?? [],
          canSend: connection.provider !== "forwarding",
        });
        this.mockEmails.set(connection.id, source);
      }
      return source;
    }

    if (connection.provider === "gmail") {
      const oauth = credentials as StoredOAuthCredentials;
      return new GmailEmailSource({ accessToken: oauth?.tokens.accessToken ?? "", from: connection.accountEmail ?? undefined });
    }
    if (connection.provider === "outlook") {
      const oauth = credentials as StoredOAuthCredentials;
      return new OutlookEmailSource({ accessToken: oauth?.tokens.accessToken ?? "" });
    }
    if (connection.provider === "zoho") {
      const oauth = credentials as StoredOAuthCredentials;
      return new ZohoEmailSource({
        accessToken: oauth?.tokens.accessToken ?? "",
        accountId: oauth?.accountId ?? "",
        from: connection.accountEmail ?? undefined,
      });
    }
    const imap = credentials as StoredImapCredentials;
    if (connection.provider === "yahoo" || connection.provider === "aol" || connection.provider === "icloud") {
      return new ImapEmailSource({
        provider: connection.provider,
        username: imap?.username ?? connection.accountEmail ?? "",
        password: imap?.password ?? "",
      });
    }
    return new MockEmailSource({ provider: connection.provider, fixtures: [], canSend: false });
  }

  calendarSource(connection: CalendarConnectionRow | null): CalendarSource | null {
    if (!connection || connection.status === "disconnected") return null;
    const settings = (connection.settings ?? {}) as Record<string, unknown>;
    const bookingLink = typeof settings.bookingLink === "string" ? settings.bookingLink : undefined;
    const credentials = parseCredentials(connection.encryptedCredentials);
    const missingOauth =
      (connection.provider === "google" && !this.env.GOOGLE_OAUTH_CLIENT_ID) ||
      (connection.provider === "outlook" && !this.env.MICROSOFT_OAUTH_CLIENT_ID);

    if (this.isMock() || missingOauth) {
      let source = this.mockCalendars.get(connection.id);
      if (!source) {
        source = new MockCalendarSource({
          provider: connection.provider,
          busy: this.seededMockBusy.get(connection.id) ?? [],
          bookingLink,
          canCreateEvents: connection.provider !== "calendly",
        });
        this.mockCalendars.set(connection.id, source);
      }
      return source;
    }

    if (connection.provider === "google") {
      const oauth = credentials as StoredOAuthCredentials;
      return new GoogleCalendarSource({ accessToken: oauth?.tokens.accessToken ?? "" });
    }
    if (connection.provider === "outlook") {
      const oauth = credentials as StoredOAuthCredentials;
      return new OutlookCalendarSource({ accessToken: oauth?.tokens.accessToken ?? "" });
    }
    const calendly = credentials as { token?: string } | null;
    return new CalendlyCalendarSource({
      token: calendly?.token,
      eventTypeUri: typeof settings.eventTypeUri === "string" ? settings.eventTypeUri : undefined,
      bookingLink,
      baseUrl: this.env.CALENDLY_API_BASE,
    });
  }
}

export function ensureConnectors(deps: { env: Env; connectors?: ConnectorRuntime }): ConnectorRuntime {
  if (!deps.connectors) deps.connectors = new DefaultConnectorRuntime(deps.env);
  return deps.connectors;
}
