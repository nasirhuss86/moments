-- Tracks whether storage is actually serving each chunk yet (archive.org needs a minute or two after upload).
ALTER TABLE blobs ADD COLUMN stored_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE blobs ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 1;
CREATE INDEX blobs_unconfirmed ON blobs(confirmed, stored_at);
