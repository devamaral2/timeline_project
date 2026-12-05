-- A chave de dispositivo do pipeline local de deploy (ADR 0031): a permissao `deploy:report` vale so nas rotas do relato
-- de deploy, ao lado da `transcription:work`. O SQLite nao altera CHECK, entao `device_keys` e reconstruida; as chaves
-- existentes e o indice por usuario continuam como estavam.
CREATE TABLE device_keys_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  label TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (permission IN ('transcription:work', 'deploy:report')),
  key_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP_TEXT NOT NULL,
  last_used_at TIMESTAMP_TEXT,
  revoked_at TIMESTAMP_TEXT
);
INSERT INTO device_keys_new (id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at)
  SELECT id, user_id, label, permission, key_hash, created_at, last_used_at, revoked_at FROM device_keys;
DROP TABLE device_keys;
ALTER TABLE device_keys_new RENAME TO device_keys;
CREATE INDEX device_keys_user_idx ON device_keys (user_id);

UPDATE auth_schema_meta SET version = 11 WHERE singleton = true;
