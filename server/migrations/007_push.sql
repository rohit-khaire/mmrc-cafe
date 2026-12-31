CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash bytea NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
CREATE TABLE push_keys (id integer PRIMARY KEY CHECK (id = 1), private_jwk jsonb NOT NULL);
