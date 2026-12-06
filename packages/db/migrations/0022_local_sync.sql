CREATE INDEX "conversations_updated_idx" ON "conversations" USING btree ("updated_at");--> statement-breakpoint
-- The browser's local copy catches up with "rows whose updated_at moved since
-- my watermark", so updated_at has to move on every write, not only the ones
-- Drizzle makes (its $onUpdate never sees raw SQL). A tag added or removed
-- changes how the conversation's row looks, so it touches the conversation.
CREATE OR REPLACE FUNCTION comms_touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER conversations_touch_updated_at BEFORE UPDATE ON "conversations"
  FOR EACH ROW EXECUTE FUNCTION comms_touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER messages_touch_updated_at BEFORE UPDATE ON "messages"
  FOR EACH ROW EXECUTE FUNCTION comms_touch_updated_at();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION comms_touch_conversation_from_tag() RETURNS trigger AS $$
BEGIN
  UPDATE "conversations" SET updated_at = now()
    WHERE id = COALESCE(NEW.conversation_id, OLD.conversation_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER conversation_tags_touch_conversation AFTER INSERT OR DELETE ON "conversation_tags"
  FOR EACH ROW EXECUTE FUNCTION comms_touch_conversation_from_tag();
