export interface Env {
  DB: D1Database;
  BUCKET?: R2Bucket;
  /** internet-archive | r2 */
  STORAGE_PROVIDER: string;
  IA_ACCESS_KEY?: string;
  IA_SECRET_KEY?: string;
  IA_COLLECTION: string;
  IA_PUBLISH_COLLECTION: string;
  IA_ITEM_PREFIX: string;
  IA_MAX_FILES_PER_ITEM: string;
  IA_MAX_BYTES_PER_ITEM: string;
  /** Random secret used to fake KDF salts for unknown emails (no account enumeration). */
  SERVER_SECRET: string;
  /** Shared secret for the separately hosted, trusted automation runner. */
  AUTOMATION_RUNNER_TOKEN?: string;
}

export interface Vars {
  userId: string;
}
