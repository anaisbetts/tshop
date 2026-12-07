-- Aggregated per-day install failure counts.
-- Stores only package/variant, failure reason, and coarse non-identifying
-- Android OS version + build info (never IP, user-agent, or device IDs).

CREATE TABLE IF NOT EXISTS install_failures (
  package_name TEXT NOT NULL,
  sha256 TEXT NOT NULL DEFAULT '',
  utc_day TEXT NOT NULL,
  intent TEXT NOT NULL CHECK(intent IN ('install', 'update', 'unknown')),
  reason TEXT NOT NULL,
  android_release TEXT NOT NULL DEFAULT '',
  sdk_int INTEGER NOT NULL DEFAULT 0,
  build_info TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (
    package_name,
    sha256,
    utc_day,
    intent,
    reason,
    android_release,
    sdk_int,
    build_info
  )
);

CREATE INDEX IF NOT EXISTS idx_install_failures_utc_day ON install_failures(utc_day);
