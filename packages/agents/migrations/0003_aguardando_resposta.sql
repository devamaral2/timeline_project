-- Aguardando resposta (ADR 0046): a execucao ganha o status `awaiting_user`, o agente parado numa pergunta para a pessoa. Nao e
-- final, ninguem a conduz (nao e fila nem rodando) e o varredor das execucoes paradas nao a toca. So a execucao ganha o valor:
-- o job continua com os cinco status de sempre (`agent_jobs_status_valid` fica como esta).
--
-- O SQLite nao altera CHECK, entao `agent_runs` e reconstruida (as chaves estrangeiras estao desligadas no runner, e o DROP nao
-- apaga as linhas filhas: o log, os jobs, os logs por fluxo e o agendamento seguem apontando para o mesmo nome). Voltam junto
-- com ela os SEIS indices e os DOIS gatilhos da thread obrigatoria.
CREATE TABLE agent_runs_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  agent_id TEXT REFERENCES agents (id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  project_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  payload TEXT NOT NULL DEFAULT '{}',
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  started_at TEXT,
  finished_at TEXT,
  phase TEXT,
  conversation_id TEXT REFERENCES agent_conversations (id) ON DELETE CASCADE,
  external_key TEXT,
  meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta)),
  thread_id TEXT REFERENCES agent_threads (id) ON DELETE CASCADE,
  CONSTRAINT agent_runs_status_valid CHECK (status IN ('queued', 'running', 'awaiting_user', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT agent_runs_payload_json CHECK (json_valid(payload)),
  CONSTRAINT agent_runs_result_json CHECK (result IS NULL OR json_valid(result))
);

INSERT INTO agent_runs_new (id, user_id, agent_id, kind, project_id, status, payload, result, error, created_at, updated_at, started_at, finished_at, phase, conversation_id, external_key, meta, thread_id)
  SELECT id, user_id, agent_id, kind, project_id, status, payload, result, error, created_at, updated_at, started_at, finished_at, phase, conversation_id, external_key, meta, thread_id FROM agent_runs;
DROP TABLE agent_runs;
ALTER TABLE agent_runs_new RENAME TO agent_runs;

-- Criados na 0000, 0001 e 0002; o DROP os levou junto.
CREATE INDEX agent_runs_user_idx ON agent_runs (user_id, created_at DESC, id DESC);
CREATE INDEX agent_runs_project_idx ON agent_runs (user_id, project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX agent_runs_external_unique ON agent_runs (user_id, kind, external_key)
  WHERE external_key IS NOT NULL;
CREATE INDEX agent_runs_conversation_idx ON agent_runs (conversation_id, created_at, id)
  WHERE conversation_id IS NOT NULL;
CREATE INDEX agent_runs_agent_idx ON agent_runs (agent_id, created_at DESC, id DESC) WHERE agent_id IS NOT NULL;
CREATE INDEX agent_runs_thread_idx ON agent_runs (thread_id, created_at DESC, id DESC);

CREATE TRIGGER agent_runs_thread_required_insert BEFORE INSERT ON agent_runs WHEN NEW.thread_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'agent_runs.thread_id is required');
END;
CREATE TRIGGER agent_runs_thread_required_update BEFORE UPDATE OF thread_id ON agent_runs WHEN NEW.thread_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'agent_runs.thread_id is required');
END;
