CREATE TABLE IF NOT EXISTS scheduled_posts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  request_key uuid NOT NULL,
  request_hash text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('facebook', 'instagram')),
  account_id text NOT NULL,
  caption text NOT NULL,
  image bytea NOT NULL,
  scheduled_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'processing', 'published', 'failed', 'uncertain', 'cancelled')),
  attempt_id uuid,
  processing_at timestamptz,
  provider_post_id text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_key)
);

CREATE INDEX IF NOT EXISTS scheduled_posts_due_idx
  ON scheduled_posts (scheduled_at, id) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS scheduled_posts_processing_idx
  ON scheduled_posts (processing_at) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS scheduled_posts_owner_idx
  ON scheduled_posts (owner_id, created_at DESC);
