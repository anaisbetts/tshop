-- Secondary cold-start popularity signal: cached GitHub repository star count.
-- NULL means the app does not have a tracked GitHub repository;
-- 0 means a tracked GitHub repository currently has 0 stars.
ALTER TABLE apps ADD COLUMN github_stars INTEGER
  CHECK (github_stars IS NULL OR github_stars >= 0);

ALTER TABLE apps ADD COLUMN github_stars_updated_at TEXT;
