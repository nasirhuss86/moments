CREATE TABLE secrets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  enc_data TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX secrets_owner_updated ON secrets(owner_id, deleted_at, updated_at DESC, id);
CREATE INDEX secrets_deleted_at ON secrets(deleted_at);

CREATE TABLE secret_versions (
  secret_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  enc_data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (secret_id, revision),
  FOREIGN KEY (secret_id) REFERENCES secrets(id) ON DELETE CASCADE
);
CREATE INDEX secret_versions_secret_revision ON secret_versions(secret_id, revision DESC);