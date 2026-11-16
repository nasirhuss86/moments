-- Phase 7.0: sessions for the browser extension (and later the desktop app). Additive only.
-- The token is a revocable Bearer token; only its SHA-256 is stored, like `sessions`.
CREATE TABLE device_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'extension' CHECK (kind IN ('extension', 'desktop')),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX device_sessions_user ON device_sessions(user_id, revoked);
