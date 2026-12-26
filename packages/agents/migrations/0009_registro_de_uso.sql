-- O registro de uso (spec #436, ADR 0068): um registro por execucao pedida ao agente, com quem pediu, o tipo, de quem e a
-- credencial e o modelo. O limite do uso gratis olha so os `free`. Sem chave estrangeira para `agent_runs`: apagar uma
-- execucao nao devolve a vaga. `steps` conta as chamadas ao modelo de um pedido gratis, para o teto.
CREATE TABLE agent_usage (
  run_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  credential TEXT NOT NULL CHECK (credential IN ('own', 'free', 'admin')),
  provider TEXT,
  model TEXT,
  steps INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX agent_usage_user_credential_idx ON agent_usage (user_id, credential);
