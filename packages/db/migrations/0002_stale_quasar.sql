CREATE TYPE "public"."calendar_provider" AS ENUM('google', 'outlook', 'calendly');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('connected', 'disconnected', 'error', 'pending');--> statement-breakpoint
CREATE TYPE "public"."conversation_channel" AS ENUM('sms', 'email');--> statement-breakpoint
CREATE TYPE "public"."conversation_source" AS ENUM('missed_call', 'sms', 'form', 'email');--> statement-breakpoint
CREATE TYPE "public"."email_provider" AS ENUM('gmail', 'outlook', 'yahoo', 'aol', 'zoho', 'icloud', 'forwarding');--> statement-breakpoint
CREATE TYPE "public"."inbound_email_status" AS ENUM('new', 'processed', 'ignored', 'error', 'duplicate');--> statement-breakpoint
CREATE TABLE "calendar_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" "calendar_provider" NOT NULL,
	"status" "connection_status" DEFAULT 'pending' NOT NULL,
	"account_email" text,
	"encrypted_credentials" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_connections_tenant_provider_unique" UNIQUE("tenant_id","provider")
);
--> statement-breakpoint
CREATE TABLE "email_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" "email_provider" NOT NULL,
	"status" "connection_status" DEFAULT 'pending' NOT NULL,
	"account_email" text,
	"inbound_address" text,
	"encrypted_credentials" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"sync_state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_connections_inbound_address_unique" UNIQUE("inbound_address"),
	CONSTRAINT "email_connections_tenant_provider_unique" UNIQUE("tenant_id","provider")
);
--> statement-breakpoint
CREATE TABLE "inbound_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connection_id" uuid,
	"provider" "email_provider" NOT NULL,
	"external_id" text NOT NULL,
	"content_hash" text NOT NULL,
	"thread_id" text,
	"from_email" text NOT NULL,
	"from_name" text,
	"reply_to" text,
	"subject" text DEFAULT '' NOT NULL,
	"body_text" text DEFAULT '' NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"bucket" text,
	"security_flag" boolean DEFAULT false NOT NULL,
	"extracted" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"conversation_id" uuid,
	"status" "inbound_email_status" DEFAULT 'new' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_emails_tenant_provider_external_unique" UNIQUE("tenant_id","provider","external_id"),
	CONSTRAINT "inbound_emails_tenant_content_hash_unique" UNIQUE("tenant_id","content_hash")
);
--> statement-breakpoint
ALTER TABLE "contacts" ALTER COLUMN "phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "channel" "conversation_channel" DEFAULT 'sms' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "source" "conversation_source";--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "connect_link_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_connections" ADD CONSTRAINT "email_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_connection_id_email_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."email_connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_connections_tenant_idx" ON "calendar_connections" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "email_connections_tenant_idx" ON "email_connections" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "inbound_emails_tenant_idx" ON "inbound_emails" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "inbound_emails_conversation_idx" ON "inbound_emails" USING btree ("conversation_id");--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tenant_email_unique" UNIQUE("tenant_id","email");