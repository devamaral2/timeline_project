-- O link da agenda (ADR 0027): o segredo que dá leitura sem login. Só o hash entra no banco.
CREATE TABLE share_links (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP_TEXT NOT NULL,
  revoked_at TIMESTAMP_TEXT
);
-- Um link ativo por usuário: gerar outro revoga o anterior na mesma transação.
CREATE UNIQUE INDEX share_links_active_user_idx ON share_links (user_id) WHERE revoked_at IS NULL;

UPDATE auth_schema_meta SET version = 10 WHERE singleton = true;
