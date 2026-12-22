CREATE TABLE "connect_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"external_account_id" text NOT NULL,
	"label" text NOT NULL,
	"inbox_id" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"activated_at" timestamp with time zone,
	"credentials_encrypted" text,
	"token_expires_at" timestamp with time zone,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connect_connections_account_unq" UNIQUE("provider","external_account_id")
);
--> statement-breakpoint
CREATE TABLE "connect_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"conversation_id" text,
	"message_id" text,
	"direction" text NOT NULL,
	"external_id" text,
	"opener" boolean DEFAULT false NOT NULL,
	"reported_status" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connect_messages_external_unq" UNIQUE("connection_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "connect_threads" (
	"connection_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"external_contact_id" text,
	"external_thread_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connect_threads_connection_id_conversation_id_pk" PRIMARY KEY("connection_id","conversation_id")
);
--> statement-breakpoint
ALTER TABLE "connect_connections" ADD CONSTRAINT "connect_connections_inbox_id_inboxes_id_fk" FOREIGN KEY ("inbox_id") REFERENCES "public"."inboxes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_connections" ADD CONSTRAINT "connect_connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_messages" ADD CONSTRAINT "connect_messages_connection_id_connect_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connect_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_messages" ADD CONSTRAINT "connect_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_messages" ADD CONSTRAINT "connect_messages_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_threads" ADD CONSTRAINT "connect_threads_connection_id_connect_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connect_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_threads" ADD CONSTRAINT "connect_threads_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connect_messages_message_unq" ON "connect_messages" USING btree ("connection_id","message_id");--> statement-breakpoint
CREATE INDEX "connect_messages_created_idx" ON "connect_messages" USING btree ("connection_id","created_at");--> statement-breakpoint
CREATE INDEX "connect_threads_external_idx" ON "connect_threads" USING btree ("connection_id","external_thread_id");