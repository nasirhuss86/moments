CREATE TABLE automation_youtube_cookies (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  cookies_enc TEXT NOT NULL,
  cookie_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
