import type { CalendarSource, EmailSource, InboundEmail, SentEmail } from "@tj/connectors";
import type { CalendarConnectionRow, Database, EmailConnectionRow } from "@tj/db";
import type { InferenceRouter } from "@tj/inference";
import type { SmsTransport } from "@tj/messaging";
import type { Env } from "../env.js";

export interface ConnectorRuntime {
  emailSource(connection: EmailConnectionRow): Promise<EmailSource> | EmailSource;
  calendarSource(connection: CalendarConnectionRow | null): Promise<CalendarSource | null> | CalendarSource | null;
  seedMockEmails?(connectionId: string, emails: InboundEmail[]): void;
  sentEmails?(connectionId: string): SentEmail[];
  seedMockCalendarBusy?(connectionId: string, busy: Array<{ start: Date; end: Date }>): void;
}

export interface ServerDeps {
  env: Env;
  db: Database;
  transport: SmsTransport;
  router: InferenceRouter;
  connectors?: ConnectorRuntime;
  now?: () => Date;
}
