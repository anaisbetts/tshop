CREATE INDEX IF NOT EXISTS idx_audit_log_created_at
  ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor
  ON audit_log(actor, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_releases_state_created
  ON releases(state, created_at DESC);
