-- User-created, durable download and upload pipelines. Credentials and source
-- URLs are encrypted by the Worker before they are persisted.
CREATE TABLE automations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL,
  cookies_enc TEXT,
  api_key_id TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX automations_owner ON automations(owner_id, updated_at DESC);

CREATE TABLE automation_jobs (
  id TEXT PRIMARY KEY,
  automation_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  job_name TEXT NOT NULL,
  source_enc TEXT NOT NULL,
  config_json TEXT NOT NULL,
  resume INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT,
  stage_num INTEGER NOT NULL DEFAULT 0,
  total_stages INTEGER NOT NULL DEFAULT 0,
  progress INTEGER NOT NULL DEFAULT 0,
  upload_pct INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  results_json TEXT NOT NULL DEFAULT '[]',
  runner_state_enc TEXT,
  error TEXT,
  runner_id TEXT,
  heartbeat_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (automation_id) REFERENCES automations(id)
);
CREATE INDEX automation_jobs_owner ON automation_jobs(owner_id, created_at DESC);
CREATE INDEX automation_jobs_queue ON automation_jobs(status, created_at);

CREATE TABLE automation_runner_status (
  id TEXT PRIMARY KEY,
  last_seen_at INTEGER NOT NULL
);
