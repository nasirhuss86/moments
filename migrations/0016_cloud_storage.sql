ALTER TABLE api_keys ADD COLUMN expires_at INTEGER;
ALTER TABLE api_keys ADD COLUMN purpose TEXT;
ALTER TABLE api_keys ADD COLUMN transfer_id TEXT;
CREATE INDEX api_keys_transfer ON api_keys(transfer_id) WHERE transfer_id IS NOT NULL;

CREATE TABLE cloud_connections (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'dropbox', 'onedrive')),
  label_enc TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  scopes TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected',
  reauth_reason TEXT,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id, provider),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX cloud_connections_owner ON cloud_connections(owner_id, provider);

CREATE TABLE cloud_oauth_states (
  nonce TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  verifier_enc TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX cloud_oauth_states_expiry ON cloud_oauth_states(expires_at);

CREATE TABLE cloud_transfers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('import', 'export')),
  scope TEXT NOT NULL CHECK (scope IN ('selected', 'full')),
  selection_enc TEXT NOT NULL,
  options_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  total_files INTEGER NOT NULL DEFAULT 0,
  done_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  done_bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  api_key_id TEXT,
  api_key_enc TEXT,
  runner_id TEXT,
  runner_slot INTEGER,
  runner_state_enc TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  heartbeat_at INTEGER,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (connection_id) REFERENCES cloud_connections(id) ON DELETE CASCADE,
  FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE SET NULL
);
CREATE INDEX cloud_transfers_owner_time ON cloud_transfers(owner_id, created_at DESC);
CREATE INDEX cloud_transfers_queue ON cloud_transfers(status, created_at);

CREATE TABLE cloud_transfer_files (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL,
  remote_ref_enc TEXT NOT NULL,
  remote_ref_hash TEXT NOT NULL,
  metadata_enc TEXT NOT NULL,
  destination_ref_enc TEXT,
  item_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  size INTEGER NOT NULL DEFAULT 0,
  done_bytes INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  source_modified_at TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (transfer_id) REFERENCES cloud_transfers(id) ON DELETE CASCADE
);
CREATE INDEX cloud_transfer_files_queue ON cloud_transfer_files(transfer_id, status, created_at);
CREATE UNIQUE INDEX cloud_transfer_files_remote ON cloud_transfer_files(transfer_id, remote_ref_hash);
CREATE UNIQUE INDEX cloud_transfer_files_item ON cloud_transfer_files(transfer_id, item_id) WHERE item_id IS NOT NULL;

CREATE TABLE cloud_runner_slots (
  slot INTEGER PRIMARY KEY CHECK (slot IN (0, 1)),
  transfer_id TEXT UNIQUE,
  runner_id TEXT,
  claimed_at INTEGER
);
INSERT INTO cloud_runner_slots (slot) VALUES (0), (1);
