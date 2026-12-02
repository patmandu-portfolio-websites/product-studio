CREATE TABLE IF NOT EXISTS studio_users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text,
  verified boolean NOT NULL DEFAULT false,
  verify_hash text,
  verify_expires_at timestamptz,
  reset_hash text,
  reset_expires_at timestamptz
);
CREATE TABLE IF NOT EXISTS studio_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS studio_sessions_expiry ON studio_sessions (expires_at);
CREATE TABLE IF NOT EXISTS studio_auth_limits (
  action text NOT NULL,
  bucket bigint NOT NULL,
  count integer NOT NULL,
  PRIMARY KEY (action, bucket)
);
