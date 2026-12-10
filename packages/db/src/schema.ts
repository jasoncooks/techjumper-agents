import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { LeadFields, TenantConfig } from "@tj/core";

export const nicheEnum = pgEnum("niche", ["electrician", "groomer", "auto_shop", "contractor"]);
export const tenantStatusEnum = pgEnum("tenant_status", ["registering", "shadow", "live", "paused"]);
export const conversationStatusEnum = pgEnum("conversation_status", ["active", "handoff", "booked", "closed"]);
export const messageDirectionEnum = pgEnum("message_direction", ["inbound", "outbound"]);
export const messageSenderEnum = pgEnum("message_sender", ["lead", "agent", "owner", "system"]);
export const messageStatusEnum = pgEnum("message_status", ["queued", "sent", "delivered", "failed", "received"]);
export const contactSourceEnum = pgEnum("contact_source", ["missed_call", "sms", "form"]);
export const bookingStatusEnum = pgEnum("booking_status", ["pending", "confirmed", "cancelled"]);
export const eventLevelEnum = pgEnum("event_level", ["info", "warn", "error"]);
export const consentTypeEnum = pgEnum("consent_type", ["first_contact", "opt_out", "opt_in", "help"]);
export const auditActorEnum = pgEnum("audit_actor", ["admin", "owner_sms", "system"]);
export const pendingChangeStatusEnum = pgEnum("pending_change_status", ["pending", "applied", "rejected", "expired"]);
export const jobStatusEnum = pgEnum("job_status", ["queued", "running", "done", "failed", "dead"]);
export const emailProviderEnum = pgEnum("email_provider", ["gmail", "outlook", "yahoo", "aol", "zoho", "icloud", "forwarding"]);
export const calendarProviderEnum = pgEnum("calendar_provider", ["google", "outlook", "calendly"]);
export const connectionStatusEnum = pgEnum("connection_status", ["connected", "disconnected", "error", "pending"]);
export const inboundEmailStatusEnum = pgEnum("inbound_email_status", ["new", "processed", "ignored", "error", "duplicate"]);
export const conversationChannelEnum = pgEnum("conversation_channel", ["sms", "email"]);
export const conversationSourceEnum = pgEnum("conversation_source", ["missed_call", "sms", "form", "email"]);

export const tenants = pgTable("tenants", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  businessName: text("business_name").notNull(),
  niche: nicheEnum("niche").notNull(),
  status: tenantStatusEnum("status").notNull().default("registering"),
  timezone: text("timezone").notNull().default("America/New_York"),
  plan: text("plan").notNull().default("starter"),
  ownerMobiles: text("owner_mobiles").array().notNull().default(sql`'{}'::text[]`),
  connectLinkVersion: integer("connect_link_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tenantConfig = pgTable("tenant_config", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  config: jsonb("config").$type<TenantConfig>().notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const phoneNumbers = pgTable(
  "phone_numbers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    e164: text("e164").notNull().unique(),
    twilioSid: text("twilio_sid"),
    messagingServiceSid: text("messaging_service_sid"),
    purpose: text("purpose").notNull().default("main"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("phone_numbers_tenant_idx").on(table.tenantId)],
);

export const tenantAgents = pgTable(
  "tenant_agents",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    promptVersion: text("prompt_version"),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.agentId] }),
    index("tenant_agents_tenant_idx").on(table.tenantId),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    phone: text("phone"),
    email: text("email"),
    name: text("name"),
    optedOut: boolean("opted_out").notNull().default(false),
    optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
    source: contactSourceEnum("source").notNull().default("sms"),
    firstContactAt: timestamp("first_contact_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("contacts_tenant_phone_unique").on(table.tenantId, table.phone),
    unique("contacts_tenant_email_unique").on(table.tenantId, table.email),
    index("contacts_tenant_idx").on(table.tenantId),
  ],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    status: conversationStatusEnum("status").notNull().default("active"),
    channel: conversationChannelEnum("channel").notNull().default("sms"),
    source: conversationSourceEnum("source"),
    currentAgent: text("current_agent"),
    fields: jsonb("fields").$type<LeadFields>().notNull().default(sql`'{}'::jsonb`),
    ownerTakeover: boolean("owner_takeover").notNull().default(false),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("conversations_tenant_idx").on(table.tenantId),
    index("conversations_contact_idx").on(table.contactId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    direction: messageDirectionEnum("direction").notNull(),
    sender: messageSenderEnum("sender").notNull(),
    body: text("body").notNull(),
    twilioSid: text("twilio_sid"),
    status: messageStatusEnum("status").notNull().default("queued"),
    agentId: text("agent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("messages_tenant_idx").on(table.tenantId),
    index("messages_conversation_idx").on(table.conversationId),
    index("messages_twilio_sid_idx").on(table.twilioSid),
  ],
);

export const ownerMessages = pgTable(
  "owner_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    direction: messageDirectionEnum("direction").notNull(),
    sender: messageSenderEnum("sender").notNull().default("system"),
    body: text("body").notNull(),
    twilioSid: text("twilio_sid"),
    status: messageStatusEnum("status").notNull().default("queued"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("owner_messages_tenant_idx").on(table.tenantId),
    index("owner_messages_twilio_sid_idx").on(table.twilioSid),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    slotStart: timestamp("slot_start", { withTimezone: true }),
    slotText: text("slot_text").notNull(),
    bookingLink: text("booking_link"),
    calendarEventId: text("calendar_event_id"),
    status: bookingStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("bookings_tenant_idx").on(table.tenantId),
    index("bookings_conversation_idx").on(table.conversationId),
  ],
);

export const eventLogs = pgTable(
  "event_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
    level: eventLevelEnum("level").notNull().default("info"),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("event_logs_tenant_idx").on(table.tenantId),
    index("event_logs_level_idx").on(table.level),
  ],
);

export const modelCalls = pgTable(
  "model_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    task: text("task").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8 }).notNull().default("0"),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("model_calls_tenant_idx").on(table.tenantId),
    index("model_calls_conversation_idx").on(table.conversationId),
  ],
);

export const consentEvents = pgTable(
  "consent_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    type: consentTypeEnum("type").notNull(),
    keyword: text("keyword"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("consent_events_tenant_idx").on(table.tenantId)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "set null" }),
    actor: auditActorEnum("actor").notNull(),
    action: text("action").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("audit_log_tenant_idx").on(table.tenantId)],
);

export const pendingOwnerChanges = pgTable(
  "pending_owner_changes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    ownerPhone: text("owner_phone").notNull(),
    proposed: jsonb("proposed").notNull(),
    summary: text("summary").notNull(),
    status: pendingChangeStatusEnum("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("pending_owner_changes_tenant_idx").on(table.tenantId)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    idempotencyKey: text("idempotency_key").unique(),
    status: jobStatusEnum("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("jobs_tenant_idx").on(table.tenantId),
    index("jobs_status_run_at_idx").on(table.status, table.runAt),
  ],
);

export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.bucketKey, table.windowStart] }),
    index("rate_limit_buckets_tenant_idx").on(table.tenantId),
  ],
);

export const emailConnections = pgTable(
  "email_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    provider: emailProviderEnum("provider").notNull(),
    status: connectionStatusEnum("status").notNull().default("pending"),
    accountEmail: text("account_email"),
    inboundAddress: text("inbound_address").unique(),
    encryptedCredentials: text("encrypted_credentials"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    syncState: jsonb("sync_state").notNull().default(sql`'{}'::jsonb`),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("email_connections_tenant_provider_unique").on(table.tenantId, table.provider),
    index("email_connections_tenant_idx").on(table.tenantId),
  ],
);

export const calendarConnections = pgTable(
  "calendar_connections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    provider: calendarProviderEnum("provider").notNull(),
    status: connectionStatusEnum("status").notNull().default("pending"),
    accountEmail: text("account_email"),
    encryptedCredentials: text("encrypted_credentials"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    settings: jsonb("settings").notNull().default(sql`'{}'::jsonb`),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("calendar_connections_tenant_provider_unique").on(table.tenantId, table.provider),
    index("calendar_connections_tenant_idx").on(table.tenantId),
  ],
);

export const inboundEmails = pgTable(
  "inbound_emails",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => emailConnections.id, { onDelete: "set null" }),
    provider: emailProviderEnum("provider").notNull(),
    externalId: text("external_id").notNull(),
    contentHash: text("content_hash").notNull(),
    threadId: text("thread_id"),
    fromEmail: text("from_email").notNull(),
    fromName: text("from_name"),
    replyTo: text("reply_to"),
    subject: text("subject").notNull().default(""),
    bodyText: text("body_text").notNull().default(""),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    bucket: text("bucket"),
    securityFlag: boolean("security_flag").notNull().default(false),
    extracted: jsonb("extracted").notNull().default(sql`'{}'::jsonb`),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    status: inboundEmailStatusEnum("status").notNull().default("new"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("inbound_emails_tenant_provider_external_unique").on(table.tenantId, table.provider, table.externalId),
    unique("inbound_emails_tenant_content_hash_unique").on(table.tenantId, table.contentHash),
    index("inbound_emails_tenant_idx").on(table.tenantId),
    index("inbound_emails_conversation_idx").on(table.conversationId),
  ],
);

export const schema = {
  tenants,
  tenantConfig,
  phoneNumbers,
  tenantAgents,
  contacts,
  conversations,
  messages,
  ownerMessages,
  bookings,
  eventLogs,
  modelCalls,
  consentEvents,
  auditLog,
  pendingOwnerChanges,
  jobs,
  rateLimitBuckets,
  emailConnections,
  calendarConnections,
  inboundEmails,
};

export type Database = import("drizzle-orm/node-postgres").NodePgDatabase<typeof schema>;
