import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { TenantConfig } from "@tj/core";
import type { Database } from "./schema.js";
import {
  auditLog,
  bookings,
  calendarConnections,
  consentEvents,
  contacts,
  conversations,
  emailConnections,
  eventLogs,
  inboundEmails,
  jobs,
  messages,
  modelCalls,
  ownerMessages,
  pendingOwnerChanges,
  rateLimitBuckets,
  tenantAgents,
  tenantConfig,
  tenants,
} from "./schema.js";

export type TenantRow = typeof tenants.$inferSelect;
export type ContactRow = typeof contacts.$inferSelect;
export type ConversationRow = typeof conversations.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type OwnerMessageRow = typeof ownerMessages.$inferSelect;
export type BookingRow = typeof bookings.$inferSelect;
export type EmailConnectionRow = typeof emailConnections.$inferSelect;
export type CalendarConnectionRow = typeof calendarConnections.$inferSelect;
export type InboundEmailRow = typeof inboundEmails.$inferSelect;

export interface CreateMessageInput {
  conversationId: string;
  direction: "inbound" | "outbound";
  sender: "lead" | "agent" | "owner" | "system";
  body: string;
  twilioSid?: string | null;
  status?: "queued" | "sent" | "delivered" | "failed" | "received";
  agentId?: string | null;
  createdAt?: Date;
}

export interface CreateOwnerMessageInput {
  direction: "inbound" | "outbound";
  sender: "owner" | "system" | "agent";
  body: string;
  twilioSid?: string | null;
  status?: "queued" | "sent" | "delivered" | "failed" | "received";
  createdAt?: Date;
}

export interface CreateBookingInput {
  conversationId: string;
  contactId: string;
  slotStart?: Date | null;
  slotText: string;
  bookingLink?: string | null;
  calendarEventId?: string | null;
  status?: "pending" | "confirmed" | "cancelled";
}

export interface ConversationPatch {
  status?: "active" | "handoff" | "booked" | "closed";
  channel?: "sms" | "email";
  source?: "missed_call" | "sms" | "form" | "email" | null;
  currentAgent?: string | null;
  fields?: Record<string, unknown>;
  ownerTakeover?: boolean;
  lastMessageAt?: Date | null;
}

export interface UpsertEmailConnectionInput {
  provider: EmailConnectionRow["provider"];
  status?: EmailConnectionRow["status"];
  accountEmail?: string | null;
  inboundAddress?: string | null;
  encryptedCredentials?: string | null;
  scopes?: string[];
  syncState?: Record<string, unknown>;
  lastSyncAt?: Date | null;
  lastError?: string | null;
}

export interface UpsertCalendarConnectionInput {
  provider: CalendarConnectionRow["provider"];
  status?: CalendarConnectionRow["status"];
  accountEmail?: string | null;
  encryptedCredentials?: string | null;
  scopes?: string[];
  settings?: Record<string, unknown>;
  lastSyncAt?: Date | null;
  lastError?: string | null;
}

export interface CreateInboundEmailInput {
  connectionId?: string | null;
  provider: InboundEmailRow["provider"];
  externalId: string;
  contentHash: string;
  threadId?: string | null;
  fromEmail: string;
  fromName?: string | null;
  replyTo?: string | null;
  subject: string;
  bodyText: string;
  receivedAt: Date;
}

export function tenantRepo(db: Database, tenantId: string) {
  async function deleteContactRow(contact: ContactRow | null): Promise<void> {
    const conversationRows = contact
      ? await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.tenantId, tenantId), eq(conversations.contactId, contact.id)))
      : [];
    const conversationIds = conversationRows.map((row) => row.id);

    const jobRows = await db
      .select({ id: jobs.id, payload: jobs.payload })
      .from(jobs)
      .where(eq(jobs.tenantId, tenantId));
    const jobIds = jobRows
      .filter((row) => {
        if (conversationIds.includes(String(row.payload.conversationId ?? ""))) return true;
        const identifiers = [row.payload.to, row.payload.from, row.payload.phone];
        if (contact?.phone && identifiers.some((value) => value === contact.phone)) return true;
        if (contact?.email && identifiers.some((value) => value === contact.email)) return true;
        return false;
      })
      .map((row) => row.id);
    if (jobIds.length > 0) {
      await db.delete(jobs).where(and(eq(jobs.tenantId, tenantId), inArray(jobs.id, jobIds)));
    }

    if (!contact) return;
    if (conversationIds.length > 0) {
      await db
        .delete(bookings)
        .where(and(eq(bookings.tenantId, tenantId), inArray(bookings.conversationId, conversationIds)));
      await db
        .delete(messages)
        .where(and(eq(messages.tenantId, tenantId), inArray(messages.conversationId, conversationIds)));
      await db
        .delete(conversations)
        .where(and(eq(conversations.tenantId, tenantId), inArray(conversations.id, conversationIds)));
    }
    await db
      .delete(consentEvents)
      .where(and(eq(consentEvents.tenantId, tenantId), eq(consentEvents.contactId, contact.id)));
    await db.delete(contacts).where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, contact.id)));
  }

  return {
    tenantId,

    async getTenant(): Promise<TenantRow | null> {
      const [row] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      return row ?? null;
    },

    async updateTenant(
      patch: Partial<Pick<TenantRow, "status" | "ownerMobiles" | "businessName" | "timezone" | "plan" | "connectLinkVersion">>,
    ) {
      const [row] = await db
        .update(tenants)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(tenants.id, tenantId))
        .returning();
      return row ?? null;
    },

    async getConfig(): Promise<{ config: TenantConfig; version: number; updatedAt: Date } | null> {
      const [row] = await db
        .select()
        .from(tenantConfig)
        .where(eq(tenantConfig.tenantId, tenantId))
        .limit(1);
      if (!row) return null;
      return { config: row.config, version: row.version, updatedAt: row.updatedAt };
    },

    async setConfig(config: TenantConfig): Promise<{ config: TenantConfig; version: number }> {
      const [row] = await db
        .insert(tenantConfig)
        .values({ tenantId, config, version: 1 })
        .onConflictDoUpdate({
          target: tenantConfig.tenantId,
          set: {
            config,
            version: sql`${tenantConfig.version} + 1`,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!row) throw new Error("failed to save tenant config");
      return { config: row.config, version: row.version };
    },

    async listAgents() {
      return db.select().from(tenantAgents).where(eq(tenantAgents.tenantId, tenantId));
    },

    async getAgent(agentId: string) {
      const [row] = await db
        .select()
        .from(tenantAgents)
        .where(and(eq(tenantAgents.tenantId, tenantId), eq(tenantAgents.agentId, agentId)))
        .limit(1);
      return row ?? null;
    },

    async setAgent(
      agentId: string,
      patch: { enabled?: boolean; settings?: Record<string, unknown>; promptVersion?: string | null },
    ) {
      const [row] = await db
        .insert(tenantAgents)
        .values({
          tenantId,
          agentId,
          enabled: patch.enabled ?? false,
          settings: patch.settings ?? {},
          promptVersion: patch.promptVersion ?? null,
        })
        .onConflictDoUpdate({
          target: [tenantAgents.tenantId, tenantAgents.agentId],
          set: {
            ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
            ...(patch.settings === undefined ? {} : { settings: patch.settings }),
            ...(patch.promptVersion === undefined ? {} : { promptVersion: patch.promptVersion }),
          },
        })
        .returning();
      return row ?? null;
    },

    async findContactByPhone(phone: string): Promise<ContactRow | null> {
      const [row] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.phone, phone)))
        .limit(1);
      return row ?? null;
    },

    async findContactByEmail(email: string): Promise<ContactRow | null> {
      const [row] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.email, email.trim().toLowerCase())))
        .limit(1);
      return row ?? null;
    },

    async getContact(id: string): Promise<ContactRow | null> {
      const [row] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, id)))
        .limit(1);
      return row ?? null;
    },

    async upsertContact(input: {
      phone?: string | null;
      email?: string | null;
      source?: "missed_call" | "sms" | "form";
      name?: string | null;
    }): Promise<ContactRow> {
      const phone = input.phone?.trim() || null;
      const email = input.email?.trim().toLowerCase() || null;
      if (!phone && !email) throw new Error("contact requires a phone or email");

      const condition = phone
        ? and(eq(contacts.tenantId, tenantId), eq(contacts.phone, phone))
        : and(eq(contacts.tenantId, tenantId), eq(contacts.email, email as string));
      const [existing] = await db.select().from(contacts).where(condition).limit(1);
      if (existing) {
        const patch: Partial<typeof contacts.$inferInsert> = {};
        if (input.name && input.name !== existing.name) patch.name = input.name;
        if (email && !existing.email) patch.email = email;
        if (phone && !existing.phone) patch.phone = phone;
        if (Object.keys(patch).length > 0) {
          const [updated] = await db
            .update(contacts)
            .set(patch)
            .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, existing.id)))
            .returning();
          return updated ?? existing;
        }
        return existing;
      }
      const [created] = await db
        .insert(contacts)
        .values({
          tenantId,
          phone,
          email,
          source: input.source ?? "sms",
          name: input.name ?? null,
        })
        .onConflictDoNothing()
        .returning();
      if (created) return created;
      const [fallback] = await db.select().from(contacts).where(condition).limit(1);
      if (!fallback) throw new Error("failed to create contact");
      return fallback;
    },

    async updateContact(
      id: string,
      patch: {
        name?: string | null;
        email?: string | null;
        optedOut?: boolean;
        optedOutAt?: Date | null;
      },
    ): Promise<ContactRow | null> {
      const [row] = await db
        .update(contacts)
        .set(patch)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, id)))
        .returning();
      return row ?? null;
    },

    async getConversation(id: string): Promise<ConversationRow | null> {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, id)))
        .limit(1);
      return row ?? null;
    },

    async getOrCreateConversation(
      contactId: string,
      options: {
        status?: "active" | "handoff" | "booked" | "closed";
        currentAgent?: string | null;
        channel?: "sms" | "email";
        source?: "missed_call" | "sms" | "form" | "email" | null;
      } = {},
    ): Promise<ConversationRow> {
      const status = options.status ?? "active";
      const [existing] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.tenantId, tenantId),
            eq(conversations.contactId, contactId),
            eq(conversations.status, status),
            ...(options.channel ? [eq(conversations.channel, options.channel)] : []),
          ),
        )
        .orderBy(desc(conversations.createdAt))
        .limit(1);
      if (existing) return existing;
      const [created] = await db
        .insert(conversations)
        .values({
          tenantId,
          contactId,
          status,
          channel: options.channel ?? "sms",
          source: options.source ?? null,
          currentAgent: options.currentAgent ?? "intake",
          fields: {},
        })
        .returning();
      if (!created) throw new Error("failed to create conversation");
      return created;
    },

    async updateConversation(id: string, patch: ConversationPatch): Promise<ConversationRow | null> {
      const [row] = await db
        .update(conversations)
        .set(patch)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, id)))
        .returning();
      return row ?? null;
    },

    async listActiveConversations(limit = 5): Promise<ConversationRow[]> {
      return db
        .select()
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), inArray(conversations.status, ["active", "handoff"])))
        .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`))
        .limit(limit);
    },

    async listConversations(limit = 50): Promise<ConversationRow[]> {
      return db
        .select()
        .from(conversations)
        .where(eq(conversations.tenantId, tenantId))
        .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`))
        .limit(limit);
    },

    async addMessage(input: CreateMessageInput): Promise<MessageRow> {
      const createdAt = input.createdAt ?? new Date();
      const [row] = await db
        .insert(messages)
        .values({
          tenantId,
          conversationId: input.conversationId,
          direction: input.direction,
          sender: input.sender,
          body: input.body,
          twilioSid: input.twilioSid ?? null,
          status: input.status ?? (input.direction === "inbound" ? "received" : "queued"),
          agentId: input.agentId ?? null,
          createdAt,
        })
        .returning();
      if (!row) throw new Error("failed to add message");
      await db
        .update(conversations)
        .set({ lastMessageAt: createdAt })
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.id, input.conversationId)));
      return row;
    },

    async updateMessage(
      id: string,
      patch: { status?: "queued" | "sent" | "delivered" | "failed" | "received"; twilioSid?: string | null; sender?: "lead" | "agent" | "owner" | "system" },
    ): Promise<MessageRow | null> {
      const [row] = await db
        .update(messages)
        .set(patch)
        .where(and(eq(messages.tenantId, tenantId), eq(messages.id, id)))
        .returning();
      return row ?? null;
    },

    async findMessageByTwilioSid(sid: string): Promise<MessageRow | null> {
      const [row] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.tenantId, tenantId), eq(messages.twilioSid, sid)))
        .limit(1);
      return row ?? null;
    },

    async getMessages(conversationId: string, limit = 100): Promise<MessageRow[]> {
      return db
        .select()
        .from(messages)
        .where(and(eq(messages.tenantId, tenantId), eq(messages.conversationId, conversationId)))
        .orderBy(asc(messages.createdAt))
        .limit(limit);
    },

    async addOwnerMessage(input: CreateOwnerMessageInput): Promise<OwnerMessageRow> {
      const [row] = await db
        .insert(ownerMessages)
        .values({
          tenantId,
          direction: input.direction,
          sender: input.sender,
          body: input.body,
          twilioSid: input.twilioSid ?? null,
          status: input.status ?? (input.direction === "inbound" ? "received" : "queued"),
          createdAt: input.createdAt ?? new Date(),
        })
        .returning();
      if (!row) throw new Error("failed to add owner message");
      return row;
    },

    async getOwnerMessages(limit = 200): Promise<OwnerMessageRow[]> {
      return db
        .select()
        .from(ownerMessages)
        .where(eq(ownerMessages.tenantId, tenantId))
        .orderBy(asc(ownerMessages.createdAt))
        .limit(limit);
    },

    async findOwnerMessageByTwilioSid(sid: string): Promise<OwnerMessageRow | null> {
      const [row] = await db
        .select()
        .from(ownerMessages)
        .where(and(eq(ownerMessages.tenantId, tenantId), eq(ownerMessages.twilioSid, sid)))
        .limit(1);
      return row ?? null;
    },

    async updateOwnerMessageStatus(
      id: string,
      status: "queued" | "sent" | "delivered" | "failed" | "received",
    ): Promise<OwnerMessageRow | null> {
      const [row] = await db
        .update(ownerMessages)
        .set({ status })
        .where(and(eq(ownerMessages.tenantId, tenantId), eq(ownerMessages.id, id)))
        .returning();
      return row ?? null;
    },

    async createBooking(input: CreateBookingInput): Promise<BookingRow> {
      const [row] = await db
        .insert(bookings)
        .values({
          tenantId,
          conversationId: input.conversationId,
          contactId: input.contactId,
          slotStart: input.slotStart ?? null,
          slotText: input.slotText,
          bookingLink: input.bookingLink ?? null,
          calendarEventId: input.calendarEventId ?? null,
          status: input.status ?? "pending",
        })
        .returning();
      if (!row) throw new Error("failed to create booking");
      return row;
    },

    async getBookingsByConversation(conversationId: string): Promise<BookingRow[]> {
      return db
        .select()
        .from(bookings)
        .where(and(eq(bookings.tenantId, tenantId), eq(bookings.conversationId, conversationId)))
        .orderBy(desc(bookings.createdAt));
    },

    async listEmailConnections(): Promise<EmailConnectionRow[]> {
      return db
        .select()
        .from(emailConnections)
        .where(eq(emailConnections.tenantId, tenantId))
        .orderBy(asc(emailConnections.provider));
    },

    async getEmailConnection(id: string): Promise<EmailConnectionRow | null> {
      const [row] = await db
        .select()
        .from(emailConnections)
        .where(and(eq(emailConnections.tenantId, tenantId), eq(emailConnections.id, id)))
        .limit(1);
      return row ?? null;
    },

    async getEmailConnectionByProvider(provider: EmailConnectionRow["provider"]): Promise<EmailConnectionRow | null> {
      const [row] = await db
        .select()
        .from(emailConnections)
        .where(and(eq(emailConnections.tenantId, tenantId), eq(emailConnections.provider, provider)))
        .limit(1);
      return row ?? null;
    },

    async upsertEmailConnection(input: UpsertEmailConnectionInput): Promise<EmailConnectionRow> {
      const [row] = await db
        .insert(emailConnections)
        .values({
          tenantId,
          provider: input.provider,
          status: input.status ?? "pending",
          accountEmail: input.accountEmail ?? null,
          inboundAddress: input.inboundAddress ?? null,
          encryptedCredentials: input.encryptedCredentials ?? null,
          scopes: input.scopes ?? [],
          syncState: input.syncState ?? {},
          lastSyncAt: input.lastSyncAt ?? null,
          lastError: input.lastError ?? null,
        })
        .onConflictDoUpdate({
          target: [emailConnections.tenantId, emailConnections.provider],
          set: {
            status: input.status ?? "pending",
            accountEmail: input.accountEmail ?? null,
            ...(input.inboundAddress === undefined ? {} : { inboundAddress: input.inboundAddress }),
            encryptedCredentials: input.encryptedCredentials ?? null,
            scopes: input.scopes ?? [],
            syncState: input.syncState ?? {},
            lastSyncAt: input.lastSyncAt ?? null,
            lastError: input.lastError ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!row) throw new Error("failed to save email connection");
      return row;
    },

    async updateEmailConnection(
      id: string,
      patch: Partial<UpsertEmailConnectionInput>,
    ): Promise<EmailConnectionRow | null> {
      const [row] = await db
        .update(emailConnections)
        .set({
          ...(patch.status === undefined ? {} : { status: patch.status }),
          ...(patch.accountEmail === undefined ? {} : { accountEmail: patch.accountEmail }),
          ...(patch.inboundAddress === undefined ? {} : { inboundAddress: patch.inboundAddress }),
          ...(patch.encryptedCredentials === undefined ? {} : { encryptedCredentials: patch.encryptedCredentials }),
          ...(patch.scopes === undefined ? {} : { scopes: patch.scopes }),
          ...(patch.syncState === undefined ? {} : { syncState: patch.syncState }),
          ...(patch.lastSyncAt === undefined ? {} : { lastSyncAt: patch.lastSyncAt }),
          ...(patch.lastError === undefined ? {} : { lastError: patch.lastError }),
          updatedAt: new Date(),
        })
        .where(and(eq(emailConnections.tenantId, tenantId), eq(emailConnections.id, id)))
        .returning();
      return row ?? null;
    },

    async listCalendarConnections(): Promise<CalendarConnectionRow[]> {
      return db
        .select()
        .from(calendarConnections)
        .where(eq(calendarConnections.tenantId, tenantId))
        .orderBy(asc(calendarConnections.provider));
    },

    async getCalendarConnection(id: string): Promise<CalendarConnectionRow | null> {
      const [row] = await db
        .select()
        .from(calendarConnections)
        .where(and(eq(calendarConnections.tenantId, tenantId), eq(calendarConnections.id, id)))
        .limit(1);
      return row ?? null;
    },

    async getCalendarConnectionByProvider(provider: CalendarConnectionRow["provider"]): Promise<CalendarConnectionRow | null> {
      const [row] = await db
        .select()
        .from(calendarConnections)
        .where(and(eq(calendarConnections.tenantId, tenantId), eq(calendarConnections.provider, provider)))
        .limit(1);
      return row ?? null;
    },

    async upsertCalendarConnection(input: UpsertCalendarConnectionInput): Promise<CalendarConnectionRow> {
      const [row] = await db
        .insert(calendarConnections)
        .values({
          tenantId,
          provider: input.provider,
          status: input.status ?? "pending",
          accountEmail: input.accountEmail ?? null,
          encryptedCredentials: input.encryptedCredentials ?? null,
          scopes: input.scopes ?? [],
          settings: input.settings ?? {},
          lastSyncAt: input.lastSyncAt ?? null,
          lastError: input.lastError ?? null,
        })
        .onConflictDoUpdate({
          target: [calendarConnections.tenantId, calendarConnections.provider],
          set: {
            status: input.status ?? "pending",
            accountEmail: input.accountEmail ?? null,
            encryptedCredentials: input.encryptedCredentials ?? null,
            scopes: input.scopes ?? [],
            settings: input.settings ?? {},
            lastSyncAt: input.lastSyncAt ?? null,
            lastError: input.lastError ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!row) throw new Error("failed to save calendar connection");
      return row;
    },

    async updateCalendarConnection(
      id: string,
      patch: Partial<UpsertCalendarConnectionInput>,
    ): Promise<CalendarConnectionRow | null> {
      const [row] = await db
        .update(calendarConnections)
        .set({
          ...(patch.status === undefined ? {} : { status: patch.status }),
          ...(patch.accountEmail === undefined ? {} : { accountEmail: patch.accountEmail }),
          ...(patch.encryptedCredentials === undefined ? {} : { encryptedCredentials: patch.encryptedCredentials }),
          ...(patch.scopes === undefined ? {} : { scopes: patch.scopes }),
          ...(patch.settings === undefined ? {} : { settings: patch.settings }),
          ...(patch.lastSyncAt === undefined ? {} : { lastSyncAt: patch.lastSyncAt }),
          ...(patch.lastError === undefined ? {} : { lastError: patch.lastError }),
          updatedAt: new Date(),
        })
        .where(and(eq(calendarConnections.tenantId, tenantId), eq(calendarConnections.id, id)))
        .returning();
      return row ?? null;
    },

    async insertInboundEmail(
      input: CreateInboundEmailInput,
    ): Promise<{ row: InboundEmailRow; duplicate: boolean }> {
      const [created] = await db
        .insert(inboundEmails)
        .values({
          tenantId,
          connectionId: input.connectionId ?? null,
          provider: input.provider,
          externalId: input.externalId.slice(0, 500),
          contentHash: input.contentHash,
          threadId: input.threadId ?? null,
          fromEmail: input.fromEmail,
          fromName: input.fromName ?? null,
          replyTo: input.replyTo ?? null,
          subject: input.subject.slice(0, 500),
          bodyText: input.bodyText.slice(0, 20_000),
          receivedAt: input.receivedAt,
        })
        .onConflictDoNothing()
        .returning();
      if (created) return { row: created, duplicate: false };
      const [existing] = await db
        .select()
        .from(inboundEmails)
        .where(
          and(
            eq(inboundEmails.tenantId, tenantId),
            sql`(${inboundEmails.contentHash} = ${input.contentHash} OR (${inboundEmails.provider} = ${input.provider} AND ${inboundEmails.externalId} = ${input.externalId.slice(0, 500)}))`,
          ),
        )
        .orderBy(desc(inboundEmails.createdAt))
        .limit(1);
      if (!existing) throw new Error("failed to store inbound email");
      return { row: existing, duplicate: true };
    },

    async getInboundEmail(id: string): Promise<InboundEmailRow | null> {
      const [row] = await db
        .select()
        .from(inboundEmails)
        .where(and(eq(inboundEmails.tenantId, tenantId), eq(inboundEmails.id, id)))
        .limit(1);
      return row ?? null;
    },

    async listInboundEmails(limit = 100): Promise<InboundEmailRow[]> {
      return db
        .select()
        .from(inboundEmails)
        .where(eq(inboundEmails.tenantId, tenantId))
        .orderBy(desc(inboundEmails.receivedAt))
        .limit(limit);
    },

    async updateInboundEmail(
      id: string,
      patch: {
        bucket?: string | null;
        securityFlag?: boolean;
        extracted?: Record<string, unknown>;
        conversationId?: string | null;
        status?: InboundEmailRow["status"];
        reason?: string | null;
      },
    ): Promise<InboundEmailRow | null> {
      const [row] = await db
        .update(inboundEmails)
        .set({
          ...(patch.bucket === undefined ? {} : { bucket: patch.bucket }),
          ...(patch.securityFlag === undefined ? {} : { securityFlag: patch.securityFlag }),
          ...(patch.extracted === undefined ? {} : { extracted: patch.extracted }),
          ...(patch.conversationId === undefined ? {} : { conversationId: patch.conversationId }),
          ...(patch.status === undefined ? {} : { status: patch.status }),
          ...(patch.reason === undefined ? {} : { reason: patch.reason }),
        })
        .where(and(eq(inboundEmails.tenantId, tenantId), eq(inboundEmails.id, id)))
        .returning();
      return row ?? null;
    },

    async findInboundEmailByThread(threadId: string, excludeId?: string): Promise<InboundEmailRow | null> {
      const conditions = [eq(inboundEmails.tenantId, tenantId), eq(inboundEmails.threadId, threadId)];
      if (excludeId) conditions.push(sql`${inboundEmails.id} <> ${excludeId}`);
      const [row] = await db
        .select()
        .from(inboundEmails)
        .where(and(...conditions))
        .orderBy(desc(inboundEmails.receivedAt))
        .limit(1);
      return row ?? null;
    },

    async getLatestConversationForContact(contactId: string): Promise<ConversationRow | null> {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.contactId, contactId)))
        .orderBy(desc(conversations.createdAt))
        .limit(1);
      return row ?? null;
    },

    async logEvent(level: "info" | "warn" | "error", type: string, message: string, data?: unknown) {
      await db.insert(eventLogs).values({ tenantId, level, type, message, data: data ?? null });
    },

    async addConsent(
      type: "first_contact" | "opt_out" | "opt_in" | "help",
      contactId: string,
      keyword?: string | null,
    ) {
      await db.insert(consentEvents).values({ tenantId, contactId, type, keyword: keyword ?? null });
    },

    async addAudit(
      actor: "admin" | "owner_sms" | "system",
      action: string,
      before: unknown,
      after: unknown,
    ) {
      await db.insert(auditLog).values({ tenantId, actor, action, before: before ?? null, after: after ?? null });
    },

    async getLatestAppliedOwnerChange() {
      const [row] = await db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.tenantId, tenantId),
            eq(auditLog.actor, "owner_sms"),
            inArray(auditLog.action, ["config.update", "config.undo"]),
          ),
        )
        .orderBy(desc(auditLog.createdAt))
        .limit(1);
      return row ?? null;
    },

    async getAuditLog(limit = 50) {
      return db
        .select()
        .from(auditLog)
        .where(eq(auditLog.tenantId, tenantId))
        .orderBy(desc(auditLog.createdAt))
        .limit(limit);
    },

    async createPendingChange(ownerPhone: string, proposed: unknown, summary: string) {
      const [row] = await db
        .insert(pendingOwnerChanges)
        .values({ tenantId, ownerPhone, proposed, summary })
        .returning();
      if (!row) throw new Error("failed to create pending change");
      return row;
    },

    async getLatestPendingChange(ownerPhone?: string) {
      const conditions = [eq(pendingOwnerChanges.tenantId, tenantId), eq(pendingOwnerChanges.status, "pending")];
      if (ownerPhone) conditions.push(eq(pendingOwnerChanges.ownerPhone, ownerPhone));
      const [row] = await db
        .select()
        .from(pendingOwnerChanges)
        .where(and(...conditions))
        .orderBy(desc(pendingOwnerChanges.createdAt))
        .limit(1);
      return row ?? null;
    },

    async setPendingChangeStatus(id: string, status: "pending" | "applied" | "rejected" | "expired") {
      const [row] = await db
        .update(pendingOwnerChanges)
        .set({ status })
        .where(and(eq(pendingOwnerChanges.tenantId, tenantId), eq(pendingOwnerChanges.id, id)))
        .returning();
      return row ?? null;
    },

    async deleteContactByPhone(phone: string): Promise<void> {
      const [contact] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.phone, phone)))
        .limit(1);
      await deleteContactRow(contact ?? null);
    },

    async deleteContactByEmail(email: string): Promise<void> {
      const [contact] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.email, email.trim().toLowerCase())))
        .limit(1);
      await deleteContactRow(contact ?? null);
    },

    async clearRateLimitBuckets(): Promise<void> {
      await db.delete(rateLimitBuckets).where(eq(rateLimitBuckets.tenantId, tenantId));
    },

    async clearModelCalls(): Promise<void> {
      await db.delete(modelCalls).where(eq(modelCalls.tenantId, tenantId));
    },

    async countContacts(): Promise<number> {
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(contacts)
        .where(eq(contacts.tenantId, tenantId));
      return row?.count ?? 0;
    },
  };
}

export type TenantRepo = ReturnType<typeof tenantRepo>;

export async function resolveEmailConnectionByInboundAddress(db: Database, address: string) {
  const normalized = address.trim().toLowerCase();
  if (!normalized) return null;
  const [row] = await db
    .select({ connection: emailConnections, tenant: tenants })
    .from(emailConnections)
    .innerJoin(tenants, eq(tenants.id, emailConnections.tenantId))
    .where(eq(emailConnections.inboundAddress, normalized))
    .limit(1);
  return row ?? null;
}

export async function findTenantBySlug(db: Database, slug: string): Promise<TenantRow | null> {
  const [row] = await db.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  return row ?? null;
}
