-- Phase 6.4: step-up tokens for dangerous actions. Additive only.
-- Issued after re-entering the password (and a 2FA code when enabled). Valid for 5 minutes,
-- only for the session that asked for it, stored hashed.
CREATE TABLE step_up_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX step_up_tokens_expiry ON step_up_tokens(expires_at);
