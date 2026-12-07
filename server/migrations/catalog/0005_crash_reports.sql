CREATE TABLE IF NOT EXISTS crash_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  crash_kind TEXT NOT NULL CHECK (crash_kind IN ('flutter', 'dart', 'android', 'unknown')),
  error_summary TEXT NOT NULL,
  error_message TEXT NOT NULL,
  stack_trace TEXT,
  logcat TEXT,
  logcat_source TEXT NOT NULL DEFAULT 'none' CHECK (logcat_source IN ('pservice_root', 'app_logcat', 'talker', 'none')),
  app_version_name TEXT,
  app_version_code INTEGER,
  app_package_name TEXT,
  channel TEXT,
  platform TEXT NOT NULL DEFAULT 'android',
  android_sdk_int INTEGER,
  device_manufacturer TEXT,
  device_model TEXT,
  device_board TEXT,
  supported_abis TEXT NOT NULL DEFAULT '[]',
  has_pservice_bridge INTEGER NOT NULL DEFAULT 0 CHECK (has_pservice_bridge IN (0, 1)),
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_crash_reports_created_at
  ON crash_reports(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_crash_reports_kind_created
  ON crash_reports(crash_kind, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_crash_reports_version_created
  ON crash_reports(app_version_code, created_at DESC, id DESC);
