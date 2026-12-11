-- Optimistic concurrency for note edits: bumped on every content/title change.
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 0 NOT NULL;
