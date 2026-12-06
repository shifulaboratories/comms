-- Access levels for API tokens: full, drafts (never messages a customer) or read.
-- Existing tokens keep full access. OAuth grants carry theirs in the scope
-- string ("comms", "comms:drafts", "comms:read").
ALTER TABLE "api_tokens" ADD COLUMN "access" text DEFAULT 'full' NOT NULL;