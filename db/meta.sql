CREATE TABLE IF NOT EXISTS meta_oauth_states (
  state_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
  session_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS meta_connections (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('facebook', 'instagram')),
  external_id text NOT NULL,
  name text NOT NULL,
  encrypted_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, platform, external_id)
);
