CREATE TABLE IF NOT EXISTS app_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_name TEXT NOT NULL,
  homepage_url TEXT NOT NULL,
  whats_cool TEXT NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('sent', 'skipped', 'failed')),
  email_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_suggestions_created_at
  ON app_suggestions(created_at DESC, id DESC);
