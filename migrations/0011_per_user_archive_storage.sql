-- Attribute new Archive.org items to the Moments owner and shard. Existing
-- shared containers stay NULL here until maintenance copies each chunk into
-- its owner's container and queues the old copy for deletion.
ALTER TABLE storage_items ADD COLUMN owner_id TEXT;
ALTER TABLE storage_items ADD COLUMN shard_number INTEGER;
CREATE INDEX storage_items_owner_open ON storage_items(account_id, owner_id, sealed, shard_number);
CREATE UNIQUE INDEX storage_items_owner_shard ON storage_items(account_id, owner_id, shard_number)
  WHERE owner_id IS NOT NULL AND shard_number IS NOT NULL;
CREATE INDEX replicas_storage_item_status ON replicas(storage_item, status);

-- Track byte usage when queued object deletions are processed.
ALTER TABLE purge_queue ADD COLUMN size INTEGER NOT NULL DEFAULT 0;
