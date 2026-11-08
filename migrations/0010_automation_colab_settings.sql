CREATE TABLE automation_colab_settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  config_enc TEXT NOT NULL,
  cookie_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
