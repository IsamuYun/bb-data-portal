CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "media_text_trgm_idx" ON "media" USING gin ("text" gin_trgm_ops);