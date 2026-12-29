ALTER TABLE "attachments" ADD COLUMN "conversation_id" text;--> statement-breakpoint
-- Filled in here rather than by each writer: an attachment always belongs to
-- its message's conversation, and one missed write site would hide a photo
-- from the "Has photos" filter.
CREATE OR REPLACE FUNCTION comms_attachment_conversation() RETURNS trigger AS $$
BEGIN
  SELECT conversation_id INTO NEW.conversation_id FROM "messages" WHERE id = NEW.message_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attachments_set_conversation BEFORE INSERT OR UPDATE OF message_id ON "attachments"
  FOR EACH ROW EXECUTE FUNCTION comms_attachment_conversation();
--> statement-breakpoint
-- Messages move when two copies of a conversation are merged.
CREATE OR REPLACE FUNCTION comms_move_message_attachments() RETURNS trigger AS $$
BEGIN
  UPDATE "attachments" SET conversation_id = NEW.conversation_id WHERE message_id = NEW.id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER messages_move_attachments AFTER UPDATE OF conversation_id ON "messages"
  FOR EACH ROW WHEN (OLD.conversation_id IS DISTINCT FROM NEW.conversation_id)
  EXECUTE FUNCTION comms_move_message_attachments();
--> statement-breakpoint
UPDATE "attachments" a SET conversation_id = m.conversation_id FROM "messages" m WHERE m.id = a.message_id;--> statement-breakpoint
CREATE INDEX "attachments_conversation_idx" ON "attachments" USING btree ("conversation_id","is_voice_memo");--> statement-breakpoint
CREATE INDEX "messages_link_idx" ON "messages" USING btree ("conversation_id") WHERE "messages"."body" ~* '(https?://|www\.)';
