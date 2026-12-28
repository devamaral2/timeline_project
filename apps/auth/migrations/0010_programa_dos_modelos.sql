-- O programa que roda modelos no computador da pessoa (ADR 0098). Ele entra com uma chave de dispositivo de permissao propria,
-- `local-models:run`, presa a UM computador (`machine_id`): as outras permissoes nao tem computador. A pessoa o liga com um codigo que
-- o web mostra uma vez: `machine_pairings` guarda so o hash, um codigo por pessoa (o novo vale no lugar do anterior), e a linha sai
-- quando ele e usado. O SQLite nao altera CHECK, entao `device_keys` e `rate_limit_buckets` sao refeitas com o que ja tem.
CREATE TABLE device_keys_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'device',
  permission TEXT,
  machine_id TEXT,
  key_hash TEXT NOT NULL UNIQUE,
  last_four TEXT,
  expires_at TIMESTAMP_TEXT,
  created_at TIMESTAMP_TEXT NOT NULL,
  last_used_at TIMESTAMP_TEXT,
  revoked_at TIMESTAMP_TEXT,
  CONSTRAINT device_keys_kind_check CHECK (
    (kind = 'device' AND permission IS NOT NULL AND permission IN ('transcription:work', 'deploy:report', 'local-models:run')
      AND last_four IS NULL AND expires_at IS NULL)
    OR (kind = 'access' AND permission IS NULL AND last_four IS NOT NULL AND length(last_four) = 4)
  ),
  CONSTRAINT device_keys_machine_check CHECK (
    (machine_id IS NOT NULL AND length(machine_id) = 36) = (permission IS NOT NULL AND permission = 'local-models:run')
  )
);
INSERT INTO device_keys_new (id, user_id, label, kind, permission, key_hash, last_four, expires_at, created_at, last_used_at, revoked_at)
  SELECT id, user_id, label, kind, permission, key_hash, last_four, expires_at, created_at, last_used_at, revoked_at FROM device_keys;
DROP TABLE device_keys;
ALTER TABLE device_keys_new RENAME TO device_keys;
CREATE INDEX device_keys_user_idx ON device_keys (user_id);

CREATE TABLE machine_pairings (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMP_TEXT NOT NULL
);

CREATE TABLE rate_limit_buckets_new (
  scope TEXT NOT NULL CHECK (scope IN ('password_email', 'password_email_address', 'password_ip', 'access_key_create', 'access_key_attempt', 'token_refresh', 'invite', 'share_link', 'machine_pairing')),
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

UPDATE auth_schema_meta SET version = 19 WHERE singleton = true;
