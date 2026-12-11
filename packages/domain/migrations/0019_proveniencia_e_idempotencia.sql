-- Proveniencia e idempotencia das escritas dos agentes (spec #346, ticket #348), em `tasks` e em `artifacts`:
--
-- * `created_by_run_id`: a execucao de agente (`agent_runs`, que mora em outro arquivo, o `agents.db`) que criou a linha.
--   E um identificador LOGICO: nao ha chave estrangeira, porque o SQLite nao liga arquivos. Nulo no que uma pessoa ou
--   o servidor criou e no que veio antes desta coluna.
-- * `idempotency_key`: a chave que o agente manda ao criar, para que um retry nao duplique o registro. A unicidade e por
--   usuario (a chave de um nunca devolve a linha de outro) e so vale onde ha chave: o indice e parcial. O artefato
--   global (sem dono) nao tem chave.
--
-- `ADD COLUMN` basta: nao mexe em nenhum CHECK. Quem reconstruir `tasks` ou `artifacts` depois (como a 0018) tem de
-- levar as duas colunas e os indices daqui.
ALTER TABLE tasks ADD COLUMN created_by_run_id TEXT
  CHECK (created_by_run_id IS NULL OR length(created_by_run_id) BETWEEN 1 AND 200);
ALTER TABLE tasks ADD COLUMN idempotency_key TEXT
  CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200);
CREATE UNIQUE INDEX tasks_idempotency_key_unique ON tasks (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX tasks_created_by_run_idx ON tasks (created_by_run_id)
  WHERE created_by_run_id IS NOT NULL;

ALTER TABLE artifacts ADD COLUMN created_by_run_id TEXT
  CHECK (created_by_run_id IS NULL OR length(created_by_run_id) BETWEEN 1 AND 200);
ALTER TABLE artifacts ADD COLUMN idempotency_key TEXT
  CHECK (idempotency_key IS NULL OR (user_id IS NOT NULL AND length(idempotency_key) BETWEEN 1 AND 200));
CREATE UNIQUE INDEX artifacts_idempotency_key_unique ON artifacts (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX artifacts_created_by_run_idx ON artifacts (created_by_run_id)
  WHERE created_by_run_id IS NOT NULL;
