-- 1) Accounts are username + password only (no name, no email).
CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  kdf_salt TEXT NOT NULL,
  kdf_iterations INTEGER NOT NULL,
  auth_hash TEXT NOT NULL,
  auth_salt TEXT NOT NULL,
  wrapped_vault_key TEXT NOT NULL,
  wrapped_hash_key TEXT NOT NULL,
  preferences TEXT,
  preferences_updated_at INTEGER NOT NULL DEFAULT 0,
  notifications_seen_at INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
INSERT INTO users_new (id, username, kdf_salt, kdf_iterations, auth_hash, auth_salt, wrapped_vault_key, wrapped_hash_key, preferences, preferences_updated_at, notifications_seen_at, is_admin, created_at)
SELECT id,
       lower(replace(replace(substr(email, 1, instr(email || '@', '@') - 1), '+', '_'), '-', '_')) || '_' || substr(id, 3, 4),
       kdf_salt, kdf_iterations, auth_hash, auth_salt, wrapped_vault_key, wrapped_hash_key, preferences, preferences_updated_at, notifications_seen_at, 0, created_at
FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
UPDATE users SET is_admin = 1 WHERE id = (SELECT id FROM users ORDER BY created_at LIMIT 1);

-- 2) Storage accounts (one or more archive.org accounts). Secret keys are encrypted at rest.
CREATE TABLE storage_accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  provider TEXT NOT NULL,               -- internet-archive | r2
  access_key TEXT,
  secret_enc TEXT,
  collection TEXT,
  screenname TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unknown', -- ok | error | unknown
  last_error TEXT,
  last_checked_at INTEGER,
  created_at INTEGER NOT NULL
);

ALTER TABLE storage_items ADD COLUMN account_id TEXT;
UPDATE storage_items SET account_id = 'acc_env';
CREATE INDEX storage_items_account ON storage_items(account_id, sealed);

-- 3) Every copy of every chunk, on every account. A chunk is safe while at least one copy is ok.
CREATE TABLE replicas (
  item_id TEXT NOT NULL,
  variant TEXT NOT NULL,
  part INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  storage_item TEXT,
  path TEXT,
  status TEXT NOT NULL,                 -- ok | pending (needs copying) | corrupt
  confirmed INTEGER NOT NULL DEFAULT 0, -- storage is serving it
  stored_at INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER,
  PRIMARY KEY (item_id, variant, part, account_id)
);
CREATE INDEX replicas_status ON replicas(status);
CREATE INDEX replicas_account ON replicas(account_id, status);
CREATE INDEX replicas_unconfirmed ON replicas(confirmed, stored_at);

INSERT INTO replicas (item_id, variant, part, account_id, storage_item, path, status, confirmed, stored_at)
SELECT item_id, variant, part, 'acc_env', storage_item, path, 'ok', confirmed, stored_at FROM blobs;

-- Checksum of the ciphertext (computed by the uploading browser).
ALTER TABLE blobs ADD COLUMN sha256 TEXT;

ALTER TABLE purge_queue ADD COLUMN account_id TEXT;
UPDATE purge_queue SET account_id = 'acc_env';

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
