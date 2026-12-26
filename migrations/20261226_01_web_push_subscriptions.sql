BEGIN;

CREATE TABLE web_push_subscriptions (
  subscription_id UUID PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX web_push_subscriptions_user_idx
  ON web_push_subscriptions (user_id);

COMMIT;
