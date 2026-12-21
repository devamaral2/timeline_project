-- A chave de acesso da pessoa (ADR 0060) mora na mesma tabela das chaves de dispositivo: `kind` separa as duas. A de
-- dispositivo continua com a sua permissao unica; a de acesso nao tem permissao (vale o papel da dona a cada pedido) e
-- guarda os 4 ultimos caracteres e a validade opcional. O SQLite nao altera CHECK, entao `device_keys` e reconstruida; as
-- chaves existentes entram como `device` e o indice por usuario continua como estava.
CREATE TABLE device_keys_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'device',
  permission TEXT,
  key_hash TEXT NOT NULL UNIQUE,
  last_four TEXT,
  expires_at TIMESTAMP_TEXT,
  created_at TIMESTAMP_TEXT NOT NULL,
  last_used_at TIMESTAMP_TEXT,
  revoked_at TIMESTAMP_TEXT,
  CONSTRAINT device_keys_kind_check CHECK (
    (kind = 'device' AND permission IS NOT NULL AND permission IN ('transcription:work', 'deploy:report')
      AND last_four IS NULL AND expires_at IS NULL)
    OR (kind = 'access' AND permission IS NULL AND last_four IS NOT NULL AND length(last_four) = 4)
  )
);
INSERT INTO device_keys_new (id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at)
  SELECT id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at FROM device_keys;
DROP TABLE device_keys;
ALTER TABLE device_keys_new RENAME TO device_keys;
CREATE INDEX device_keys_user_idx ON device_keys (user_id);

-- Os dois limites da chave (criacao por pessoa e tentativas com chave ruim por origem) usam o mesmo mecanismo do login:
-- `rate_limit_buckets` e reconstruida so para aceitar os dois escopos novos, com os contadores que ja existem.
CREATE TABLE rate_limit_buckets_new (
  scope TEXT NOT NULL CHECK (scope IN ('password_email', 'password_ip', 'access_key_create', 'access_key_attempt')),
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

UPDATE auth_schema_meta SET version = 13 WHERE singleton = true;
