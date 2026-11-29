ALTER TABLE "channel_connections" ADD COLUMN "priority" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "down_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "connection_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_connection_id_channel_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE set null ON UPDATE no action;