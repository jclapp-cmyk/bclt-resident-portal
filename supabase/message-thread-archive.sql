-- ══════════════════════════════════════════════════════════════════
-- Archive conversations
--
-- Staff can move a conversation out of the Communications inbox without
-- destroying it. archived_at is NULL for a live conversation and holds the
-- time it was archived otherwise. Archiving is a staff-side tidy-up: the
-- resident still sees the conversation in their own Messages.
--
-- No new access rule is needed: the existing staff UPDATE rule on
-- message_threads (security-hardening-2026-12.sql) covers this column, and
-- permanent deletion stays admin-only.
--
-- Run in the Supabase SQL editor. Safe to run twice.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE message_threads ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS message_threads_archived_at_idx
  ON message_threads (archived_at) WHERE archived_at IS NOT NULL;
