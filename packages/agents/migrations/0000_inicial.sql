-- O banco dos agentes (agents.db): os agentes, as execucoes, o log de cada execucao e a fila que as roda. A API nao
-- le nenhuma destas tabelas; o `project_id` e logico, porque o projeto mora no banco do dominio.

CREATE TABLE agents (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- Modelo, instrucoes e capabilities do agente: livre, quem monta o agente le o que precisa.
  config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT agents_config_json CHECK (json_valid(config))
);
CREATE INDEX agents_user_idx ON agents (user_id, created_at, id);

CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  agent_id TEXT REFERENCES agents (id) ON DELETE SET NULL,
  -- O tipo da execucao (`agent`, `voice`, ...): livre; a fila roteia por ele.
  kind TEXT NOT NULL,
  -- O projeto do dominio a que a execucao pertence, sem chave estrangeira: o projeto esta em outro banco.
  project_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  -- A entrada e os metadados da execucao: livre.
  payload TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  started_at TEXT,
  finished_at TEXT,
  CONSTRAINT agent_runs_status_valid CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT agent_runs_payload_json CHECK (json_valid(payload)),
  CONSTRAINT agent_runs_result_json CHECK (result IS NULL OR json_valid(result))
);
CREATE INDEX agent_runs_user_idx ON agent_runs (user_id, created_at DESC, id DESC);
CREATE INDEX agent_runs_project_idx ON agent_runs (user_id, project_id) WHERE project_id IS NOT NULL;

-- O log da execucao: so cresce, e quem acompanha le por cursor (`seq > ultimo`). A transcricao que a retomada usa
-- tambem mora aqui, nas linhas de tipo `message`.
CREATE TABLE agent_run_events (
  run_id TEXT NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (run_id, seq),
  CONSTRAINT agent_run_events_seq_positive CHECK (seq > 0),
  CONSTRAINT agent_run_events_payload_json CHECK (json_valid(payload))
) WITHOUT ROWID;
CREATE TRIGGER agent_run_events_append_only BEFORE UPDATE ON agent_run_events
BEGIN
  SELECT RAISE(ABORT, 'agent_run_events is append-only');
END;

CREATE TABLE agent_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT,
  concurrency_key TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  -- Cresce a cada claim. Toda escrita de uma execucao confere o numero que o worker recebeu: o que perdeu o lease
  -- fica com um numero velho e e recusado.
  fencing_token INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  available_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Pedido de cancelamento de um job que roda em outro processo: ele o ve no proximo heartbeat.
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  finished_at TEXT,
  CONSTRAINT agent_jobs_status_valid CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT agent_jobs_payload_json CHECK (json_valid(payload)),
  CONSTRAINT agent_jobs_cancel_flag CHECK (cancel_requested IN (0, 1))
);
CREATE UNIQUE INDEX agent_jobs_dedupe_unique ON agent_jobs (user_id, kind, dedupe_key);
CREATE INDEX agent_jobs_queue_idx ON agent_jobs (available_at, id) WHERE status = 'queued';
CREATE INDEX agent_jobs_lease_idx ON agent_jobs (lease_until) WHERE status = 'running';
CREATE INDEX agent_jobs_run_idx ON agent_jobs (run_id);
CREATE INDEX agent_jobs_concurrency_idx ON agent_jobs (concurrency_key, id)
  WHERE concurrency_key IS NOT NULL AND status IN ('queued', 'running');
