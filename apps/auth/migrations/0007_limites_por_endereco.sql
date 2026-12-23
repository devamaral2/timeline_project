-- Os limites por endereco (ADR 0083): o do login por senha passa a ser do par e-mail e endereco (`password_email_address`; o so
-- de e-mail, `password_email`, fica maior) e a renovacao, o convite e o link da agenda ganham limite. O SQLite nao altera
-- CHECK, entao `rate_limit_buckets` e reconstruida, com os contadores que ja existem.
CREATE TABLE rate_limit_buckets_new (
  scope TEXT NOT NULL CHECK (scope IN ('password_email', 'password_email_address', 'password_ip', 'access_key_create', 'access_key_attempt', 'token_refresh', 'invite', 'share_link')),
  subject_hash TEXT NOT NULL,
  window_started_at TIMESTAMP_TEXT NOT NULL,
  window_expires_at TIMESTAMP_TEXT NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  blocked_until TIMESTAMP_TEXT,
  updated_at TIMESTAMP_TEXT NOT NULL,
  PRIMARY KEY (scope, subject_hash)
);
INSERT INTO rate_limit_buckets_new (scope, subject_hash, window_started_at, window_expires_at, hit_count, blocked_until, updated_at)
  SELECT scope, subject_hash, window_started_at, window_expires_at, hit_count, blocked_until, updated_at FROM rate_limit_buckets;
DROP TABLE rate_limit_buckets;
ALTER TABLE rate_limit_buckets_new RENAME TO rate_limit_buckets;

UPDATE auth_schema_meta SET version = 16 WHERE singleton = true;
