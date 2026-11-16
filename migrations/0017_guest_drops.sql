-- Phase 6.1: guest upload links ("Collect photos"). Additive only.
--
-- A drop link has an ECDH P-256 key pair. The public key lives in the URL fragment, and the
-- private key is wrapped by the owner's vault key. Guests wrap each file key to the public key,
-- so they can add files but never read the album. Pending uploads live in drop_uploads, never in
-- items: the items row (same id) is created only when the owner accepts, so no library, share,
-- search or API listing can see a pending upload. Blobs and replicas are keyed by the upload id;
-- neither table has a foreign key to items.

CREATE TABLE drops (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  album_id TEXT NOT NULL,
  enc_title TEXT NOT NULL,              -- album title encrypted with the fragment title key
  public_key TEXT NOT NULL,             -- display copy; the guest page uses the fragment copy
  wrapped_private_key TEXT NOT NULL,    -- pkcs8, wrapped by the owner's vault key
  wrapped_title_key TEXT NOT NULL,      -- lets the owner rebuild the link
  expires_at INTEGER NOT NULL,
  max_files INTEGER NOT NULL,
  max_bytes INTEGER NOT NULL,
  password_salt TEXT,
  access_hash TEXT,                     -- sha256 of the password-derived access token
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  require_name INTEGER NOT NULL DEFAULT 0,
  auto_accept INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX drops_owner_album ON drops(owner_id, album_id);

CREATE TABLE drop_uploads (
  id TEXT PRIMARY KEY,                  -- becomes items.id on accept
  drop_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('photo', 'video', 'file')),
  enc_meta TEXT NOT NULL,               -- encrypted with the item key, same format as items.enc_meta
  ephemeral_public_key TEXT NOT NULL,
  wrapped_item_key TEXT NOT NULL,       -- wrapped with the ECDH-derived key
  uploader_name_enc TEXT,
  size INTEGER NOT NULL,
  parts TEXT NOT NULL,
  upload_token_hash TEXT NOT NULL,      -- only the guest that started an upload may add parts
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'pending', 'rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  FOREIGN KEY (drop_id) REFERENCES drops(id) ON DELETE CASCADE
);
CREATE INDEX drop_uploads_drop ON drop_uploads(drop_id, status);
CREATE INDEX drop_uploads_owner ON drop_uploads(owner_id, status);

-- Fixed-window counter of upload starts per hashed IP and link.
CREATE TABLE drop_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
