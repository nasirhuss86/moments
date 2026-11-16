-- Phase 6.2: stored notifications for events that can't be worked out from other rows
-- (shared-link views/downloads, cookie re-auth). data_json holds IDs, counts and
-- timestamps only, never titles or names; the client decrypts titles from ref IDs.
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX notifications_user_time ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_throttle ON notifications(user_id, type, ref_id, created_at DESC);
