-- Visitor counts for /v1/usage. No addresses are stored: each row holds a HyperLogLog sketch,
-- which can say how many different visitors there were but not who they were.
CREATE TABLE usage_daily (
  day       date NOT NULL,                 -- UTC
  kind      text NOT NULL CHECK (kind IN ('dashboard', 'api')),
  requests  bigint NOT NULL DEFAULT 0,
  sketch    bytea NOT NULL,
  PRIMARY KEY (day, kind)
);
CREATE TABLE usage_salt (
  one   boolean PRIMARY KEY DEFAULT true CHECK (one),
  salt  text NOT NULL
);
INSERT INTO usage_salt (salt) VALUES (gen_random_uuid()::text || gen_random_uuid()::text);
