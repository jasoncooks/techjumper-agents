export const NICHES = ["electrician", "groomer", "auto_shop", "contractor"] as const;
export type Niche = (typeof NICHES)[number];

export const TENANT_STATUSES = ["registering", "shadow", "live", "paused"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const CONVERSATION_STATUSES = ["active", "handoff", "booked", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export type MessageDirection = "inbound" | "outbound";
export type MessageSender = "lead" | "agent" | "owner" | "system";
export type MessageStatus = "queued" | "sent" | "delivered" | "failed" | "received";
export type ContactSource = "missed_call" | "sms" | "form";
export type BookingStatus = "pending" | "confirmed" | "cancelled";
export type EventLevel = "info" | "warn" | "error";
export type ConsentType = "first_contact" | "opt_out" | "opt_in" | "help";
export type AuditActor = "admin" | "owner_sms" | "system";
export type PendingChangeStatus = "pending" | "applied" | "rejected" | "expired";
export type JobStatus = "queued" | "running" | "done" | "failed" | "dead";

export interface LeadFields {
  name?: string;
  need?: string;
  address?: string;
  urgency?: string;
  preferredTime?: string;
  ownerAlerted?: boolean;
  [key: string]: unknown;
}

export interface TenantIdentity {
  id: string;
  slug: string;
  businessName: string;
  niche: Niche;
  timezone: string;
  status: TenantStatus;
  ownerMobiles: string[];
}

export interface ConversationView {
  id: string;
  tenantId: string;
  contactId: string;
  status: ConversationStatus;
  channel?: "sms" | "email";
  source?: "missed_call" | "sms" | "form" | "email" | null;
  currentAgent: string | null;
  fields: LeadFields;
  ownerTakeover: boolean;
  lastMessageAt: Date | null;
  createdAt: Date;
}

export interface MessageView {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  sender: MessageSender;
  body: string;
  createdAt: Date;
}

export interface ContactView {
  id: string;
  tenantId: string;
  phone: string | null;
  email?: string | null;
  name: string | null;
  optedOut: boolean;
  optedOutAt: Date | null;
  source: ContactSource;
  firstContactAt: Date;
}

export interface AgentLike {
  id: string;
  name: string;
  version: string;
}

export const DEFAULT_PIPELINE = ["intake", "qualify", "booking"] as const;
