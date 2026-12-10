import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { TenantConfig } from "@tj/core";
import type { Database } from "./schema.js";
import {
  auditLog,
  bookings,
  consentEvents,
  contacts,
  conversations,
  eventLogs,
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
  currentAgent?: string | null;
  fields?: Record<string, unknown>;
  ownerTakeover?: boolean;
  lastMessageAt?: Date | null;
}

export function tenantRepo(db: Database, tenantId: string) {
  return {
    tenantId,

    async getTenant(): Promise<TenantRow | null> {
      const [row] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
      return row ?? null;
    },

    async updateTenant(patch: Partial<Pick<TenantRow, "status" | "ownerMobiles" | "businessName" | "timezone" | "plan">>) {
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

    async getContact(id: string): Promise<ContactRow | null> {
      const [row] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, id)))
        .limit(1);
      return row ?? null;
    },

    async upsertContact(input: {
      phone: string;
      source?: "missed_call" | "sms" | "form";
      name?: string | null;
    }): Promise<ContactRow> {
      const [existing] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.phone, input.phone)))
        .limit(1);
      if (existing) {
        if (input.name && input.name !== existing.name) {
          const [updated] = await db
            .update(contacts)
            .set({ name: input.name })
            .where(and(eq(contacts.tenantId, tenantId), eq(contacts.id, existing.id)))
            .returning();
          return updated ?? existing;
        }
        return existing;
      }
      await db
        .insert(contacts)
        .values({
          tenantId,
          phone: input.phone,
          source: input.source ?? "sms",
          name: input.name ?? null,
        })
        .onConflictDoNothing();
      const [created] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.tenantId, tenantId), eq(contacts.phone, input.phone)))
        .limit(1);
      if (!created) throw new Error("failed to create contact");
      return created;
    },

    async updateContact(
      id: string,
      patch: {
        name?: string | null;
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
      options: { status?: "active" | "handoff" | "booked" | "closed"; currentAgent?: string | null } = {},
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
          return [row.payload.to, row.payload.from, row.payload.phone].some(
            (value) => typeof value === "string" && value === phone,
          );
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
