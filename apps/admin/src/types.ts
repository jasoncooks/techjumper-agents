export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export interface DayHours {
  open?: string;
  close?: string;
  closed?: boolean;
}

export interface TenantConfig {
  businessName: string;
  niche: string;
  timezone: string;
  hours: Record<Weekday, DayHours>;
  closedDates: string[];
  services: string[];
  tone: string;
  booking: { type: "link"; url: string };
  ownerMobiles: string[];
  quietHours: { start: string; end: string; allowLeadInitiated: boolean };
  handoff: { keywords: string[]; emergencyKeywords: string[]; notifyOwner: boolean };
  prices: { quoteFirmPrices: boolean; ranges: Record<string, string> };
  avgJobValue?: number;
}

export interface ConfigRow {
  config: TenantConfig;
  version: number;
  updatedAt: string;
}

export interface Tenant {
  id: string;
  slug: string;
  businessName: string;
  niche: string;
  status: string;
  timezone: string;
  plan: string;
  ownerMobiles: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TenantSummary {
  id: string;
  slug: string;
  businessName: string;
  niche: string;
  status: string;
  timezone: string;
  plan: string;
  leadCount: number;
  bookingCount: number;
  optedOutCount: number;
  lastActivity: string | null;
}

export interface PhoneNumber {
  id: string;
  tenantId: string;
  e164: string;
  twilioSid: string | null;
  messagingServiceSid: string | null;
  purpose: string;
  createdAt: string;
}

export interface AgentView {
  id: string;
  name: string;
  description: string;
  version: string;
  requiredTools: string[];
  channels: string[];
  stub: boolean;
  enabled: boolean;
  settings: Record<string, unknown>;
  defaultSettings: unknown;
  promptVersion: string | null;
}

export interface TenantCounts {
  leadCount: number;
  bookingCount: number;
  optedOutCount: number;
}

export interface TenantDetail {
  tenant: Tenant;
  config: ConfigRow | null;
  agents: AgentView[];
  numbers: PhoneNumber[];
  counts?: TenantCounts;
}

export interface ConversationSummary {
  id: string;
  status: string;
  channel: "sms" | "email";
  source: string | null;
  currentAgent: string | null;
  ownerTakeover: boolean;
  fields: Record<string, unknown>;
  lastMessageAt: string | null;
  createdAt: string;
  phone: string;
  name: string | null;
  messageCount: number;
  bookingStatus: string | null;
}

export interface Message {
  id: string;
  tenantId: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  sender: "lead" | "agent" | "owner" | "system";
  body: string;
  twilioSid: string | null;
  status: string;
  agentId: string | null;
  createdAt: string;
}

export interface Contact {
  id: string;
  tenantId: string;
  phone: string;
  name: string | null;
  optedOut: boolean;
  optedOutAt: string | null;
  source: string;
  firstContactAt: string;
}

export interface Booking {
  id: string;
  tenantId: string;
  conversationId: string;
  contactId: string;
  slotStart: string | null;
  slotText: string;
  bookingLink: string | null;
  calendarEventId: string | null;
  status: string;
  createdAt: string;
}

export interface ConversationRow {
  id: string;
  tenantId: string;
  contactId: string;
  status: string;
  channel: "sms" | "email";
  source: string | null;
  currentAgent: string | null;
  fields: Record<string, unknown>;
  ownerTakeover: boolean;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface OwnerMessage {
  id: string;
  tenantId: string;
  direction: "inbound" | "outbound";
  sender: "lead" | "agent" | "owner" | "system";
  body: string;
  twilioSid: string | null;
  status: string;
  createdAt: string;
}

export interface ConversationDetail {
  conversation: ConversationRow;
  contact: Contact | null;
  messages: Message[];
  booking: Booking | null;
  formEmail: FormEmail | null;
}

export interface FormEmail {
  id: string;
  fromEmail: string;
  fromName: string | null;
  replyTo: string | null;
  subject: string;
  bodyText: string;
  receivedAt: string;
}

export interface EventLog {
  id: string;
  tenantId: string | null;
  level: string;
  type: string;
  message: string;
  data: unknown;
  createdAt: string;
}

export interface Job {
  id: number;
  tenantId: string | null;
  type: string;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EventsResponse {
  events: EventLog[];
  jobs: Job[];
}

export interface AgentCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  requiredTools: string[];
  channels: string[];
  stub?: boolean;
  defaultSettings: unknown;
  currentPromptVersion: string;
  promptVersions: string[];
}

export interface SimulationMessage {
  id: string;
  at: string;
  direction: "inbound" | "outbound";
  sender: "lead" | "agent" | "owner" | "system";
  body: string;
  agentId: string | null;
}

export interface SimulationResult {
  tenant: Tenant;
  conversationId: string | null;
  transcript: SimulationMessage[];
  status: string | null;
  booking: Booking | null;
}

export interface EmailConnectionView {
  id: string;
  provider: string;
  status: string;
  accountEmail: string | null;
  inboundAddress: string | null;
  scopes: string[];
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarConnectionView {
  id: string;
  provider: string;
  status: string;
  accountEmail: string | null;
  scopes: string[];
  settings: Record<string, unknown>;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionsResponse {
  email: EmailConnectionView[];
  calendar: CalendarConnectionView[];
  forwardingAddress: string | null;
}

export interface InstantReplyCounts {
  formLeads: number;
  replied: number;
  booked: number;
  junk: number;
  hot: number;
  medianReplySeconds: number | null;
}

export interface InstantReplySummary {
  from: string;
  to: string;
  counts: InstantReplyCounts;
  line: string;
}

export type InboundEmailSample = "hot" | "qualified" | "junk" | "forwarded" | "custom";

export interface InboundEmailSimulationResult {
  tenant: Tenant;
  sample: InboundEmailSample;
  inboundEmailId: string;
  bucket: string | null;
  status: string;
  reason: string | null;
  conversationId: string | null;
  transcript: SimulationMessage[];
  booking: Booking | null;
  sends: Array<{ to: string; body: string; owner: boolean }>;
  ownerAlerts: string[];
  leadSends: string[];
  emailReplies: string[];
}
