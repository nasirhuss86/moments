-- Moments schema. Everything user-readable (titles, dates, GPS, comments, album
-- names) is encrypted client-side; the server only stores ciphertext plus the
-- minimum plaintext it needs to operate (sizes, flags, timestamps of server events).

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kdf_salt TEXT NOT NULL,
  kdf_iterations INTEGER NOT NULL,
  auth_hash TEXT NOT NULL,
  auth_salt TEXT NOT NULL,
  wrapped_vault_key TEXT NOT NULL,      -- vault key, encrypted with the password-derived key
  wrapped_hash_key TEXT NOT NULL,       -- HMAC key for duplicate detection, encrypted with the vault key
  preferences TEXT,
  preferences_updated_at INTEGER NOT NULL DEFAULT 0,
  notifications_seen_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Smart uploader ledger: one row per storage container (an archive.org item).
CREATE TABLE storage_items (
  identifier TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  file_count INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  sealed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- photo | video | file
  enc_meta TEXT NOT NULL,               -- encrypted with the item key
  wrapped_key TEXT NOT NULL,            -- item key, encrypted with the owner's vault key
  size INTEGER NOT NULL,
  content_hash TEXT,                    -- keyed HMAC: lets the owner find duplicates, reveals nothing to the server
  parts TEXT NOT NULL,                  -- JSON {thumb, preview, orig} part counts
  status TEXT NOT NULL,                 -- uploading | ready
  favorite INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX items_owner ON items(owner_id, created_at);
CREATE INDEX items_hash ON items(owner_id, content_hash);

CREATE TABLE blobs (
  item_id TEXT NOT NULL,
  variant TEXT NOT NULL,                -- thumb | preview | orig
  part INTEGER NOT NULL,
  storage_item TEXT NOT NULL,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (item_id, variant, part)
);

-- Storage objects waiting to be deleted (processed in small batches).
CREATE TABLE purge_queue (
  storage_item TEXT NOT NULL,
  path TEXT NOT NULL,
  provider TEXT NOT NULL,
  queued_at INTEGER NOT NULL,
  PRIMARY KEY (storage_item, path)
);

CREATE TABLE albums (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  enc_meta TEXT NOT NULL,               -- {title, description}, encrypted with the album key
  cover_item_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE album_members (
  album_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,                   -- owner | editor | viewer
  wrapped_album_key TEXT NOT NULL,      -- album key, encrypted with this member's vault key
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (album_id, user_id)
);
CREATE INDEX album_members_user ON album_members(user_id);

CREATE TABLE album_items (
  album_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  wrapped_item_key TEXT NOT NULL,       -- item key, encrypted with the album key
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (album_id, item_id)
);
CREATE INDEX album_items_item ON album_items(item_id);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  album_id TEXT NOT NULL,
  role TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  album_id TEXT NOT NULL,
  item_id TEXT,
  user_id TEXT NOT NULL,
  enc_body TEXT NOT NULL,               -- encrypted with the album key
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_album ON comments(album_id, created_at);

CREATE TABLE shares (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- items | album
  album_id TEXT,
  enc_title TEXT NOT NULL,              -- encrypted with the share key
  wrapped_album_key TEXT,               -- album shares: album key encrypted with the share key (live album)
  password_salt TEXT,
  access_hash TEXT,
  wrapped_share_key TEXT,               -- password shares: share key encrypted with the password key
  allow_download INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX shares_owner ON shares(owner_id);

CREATE TABLE share_items (
  share_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  wrapped_item_key TEXT NOT NULL,       -- item key, encrypted with the share key
  position INTEGER NOT NULL,
  PRIMARY KEY (share_id, item_id)
);

CREATE TABLE publications (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  album_id TEXT,
  identifier TEXT NOT NULL,
  title TEXT NOT NULL,
  meta TEXT NOT NULL,                   -- JSON archive.org metadata (title, description, license, creator)
  status TEXT NOT NULL,                 -- uploading | published | failed
  file_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX publications_owner ON publications(owner_id);
