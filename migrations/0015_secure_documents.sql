ALTER TABLE items ADD COLUMN key_scope TEXT NOT NULL DEFAULT 'vault' CHECK (key_scope IN ('vault', 'secure'));
CREATE INDEX items_owner_scope_created ON items(owner_id, key_scope, created_at DESC, id);

ALTER TABLE shares ADD COLUMN key_scope TEXT NOT NULL DEFAULT 'vault' CHECK (key_scope IN ('vault', 'secure'));
ALTER TABLE shares ADD COLUMN one_time INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN consumed_at INTEGER;
ALTER TABLE shares ADD COLUMN watermark INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN view_token_hash TEXT;
CREATE INDEX shares_owner_scope_created ON shares(owner_id, key_scope, created_at DESC);

ALTER TABLE purge_queue ADD COLUMN item_id TEXT;
ALTER TABLE purge_queue ADD COLUMN owner_id TEXT;
ALTER TABLE purge_queue ADD COLUMN key_scope TEXT;
CREATE INDEX purge_queue_owner_scope ON purge_queue(owner_id, key_scope, queued_at);
