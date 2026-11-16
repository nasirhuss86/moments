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
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_API_KEY?: string;
  GOOGLE_APP_ID?: string;
  DROPBOX_APP_KEY?: string;
  DROPBOX_APP_SECRET?: string;
  MS_CLIENT_ID?: string;
  MS_CLIENT_SECRET?: string;
  /** Tests only: loopback http origin of a mock provider server. Ignored for any non-loopback value. */
  CLOUD_PROVIDER_TEST_ORIGIN?: string;
  /** Tests only: a loopback http origin (e.g. a local webhook receiver) exempt from the webhook URL rules. Ignored for any non-loopback value. */
  WEBHOOK_TEST_ORIGIN?: string;
}

export interface Vars {
  userId: string;
  /** Set when the request came from a device session (browser extension) instead of the web cookie. */
  deviceId?: string;
}
