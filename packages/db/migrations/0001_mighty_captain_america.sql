CREATE TABLE "owner_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"direction" "message_direction" NOT NULL,
	"sender" "message_sender" DEFAULT 'system' NOT NULL,
	"body" text NOT NULL,
	"twilio_sid" text,
	"status" "message_status" DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "owner_messages" ADD CONSTRAINT "owner_messages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "owner_messages_tenant_idx" ON "owner_messages" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "owner_messages_twilio_sid_idx" ON "owner_messages" USING btree ("twilio_sid");