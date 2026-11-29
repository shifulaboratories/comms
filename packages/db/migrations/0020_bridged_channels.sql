ALTER TYPE "public"."channel_provider" ADD VALUE IF NOT EXISTS 'matrix';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'whatsapp';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'instagram';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'messenger';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'signal';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'telegram';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'sms';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'linkedin';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'discord';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'slack';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'x';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'other';--> statement-breakpoint
ALTER TYPE "public"."channel_type" ADD VALUE IF NOT EXISTS 'multi';--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "sync_cursor" text;