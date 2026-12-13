-- As extensoes do agents.db para os fluxos que hoje sao tarefas de agente (spec #346, slice S01): a execucao ganha fase,
-- conversa, identidade externa e metadados; nascem a conversa, o log por fluxo de bytes (o log de deploy) e o
-- agendamento. Congelado: varias fatias constroem sobre estas colunas, e uma 0002 so entra por uma fatia de cada vez.

-- A conversa: o historico do chat mora aqui (cada turno e uma execucao). `kind`: `chat` (o chat do app) ou `local` (a
-- sessao do Claude Code local, relatada pelo desktop). `external_key` e a identidade que quem relata de fora escolhe
-- (o `sessionId` local); a titulo, projeto, modo e escolha de revisao moram em `title`, `project_id` e `meta`.
CREATE TABLE agent_conversations (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  title TEXT,
  -- O projeto logico do dominio, sem chave estrangeira: ele esta em outro banco.
  project_id TEXT,
  external_key TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT agent_conversations_kind_valid CHECK (kind IN ('chat', 'local')),
  CONSTRAINT agent_conversations_meta_json CHECK (json_valid(meta))
);
CREATE UNIQUE INDEX agent_conversations_external_unique ON agent_conversations (user_id, kind, external_key)
  WHERE external_key IS NOT NULL;
CREATE INDEX agent_conversations_user_idx ON agent_conversations (user_id, updated_at DESC, id DESC);
CREATE INDEX agent_conversations_project_idx ON agent_conversations (user_id, project_id) WHERE project_id IS NOT NULL;

-- A execucao: `phase` e o estado fino (o `status` segue com os cinco valores), `conversation_id` liga o turno a conversa
-- (apagar a conversa apaga os turnos), `external_key` e a identidade idempotente de quem relata de fora (o `runId` do
-- deploy, o turno do chat local) e `meta` e livre (tipo, titulo, o que a tela precisa e nao e a entrada).
ALTER TABLE agent_runs ADD COLUMN phase TEXT;
ALTER TABLE agent_runs ADD COLUMN conversation_id TEXT REFERENCES agent_conversations (id) ON DELETE CASCADE;
ALTER TABLE agent_runs ADD COLUMN external_key TEXT;
ALTER TABLE agent_runs ADD COLUMN meta TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(meta));
CREATE UNIQUE INDEX agent_runs_external_unique ON agent_runs (user_id, kind, external_key)
  WHERE external_key IS NOT NULL;
CREATE INDEX agent_runs_conversation_idx ON agent_runs (conversation_id, created_at, id)
  WHERE conversation_id IS NOT NULL;
CREATE INDEX agent_runs_agent_idx ON agent_runs (agent_id, created_at DESC, id DESC) WHERE agent_id IS NOT NULL;

-- O log por fluxo de bytes de uma execucao (o log de cada etapa do deploy; ADR 0031). `stream` e a chave do fluxo
-- (o id da etapa). O relator manda pedacos por deslocamento em bytes DO ARQUIVO: `received` e quantos bytes do arquivo a
-- API ja tem (so se anexa no deslocamento igual a ele). Os tetos apagam pedacos do meio e marcam `truncated`; `received`
-- segue contando tudo. `removed_at` marca a retencao: o texto sai, o tamanho recebido fica. Nao e o log de atualizacoes
-- (`agent_run_events`), que so cresce e e lido por cursor.
CREATE TABLE agent_run_logs (
  run_id TEXT NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  stream TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  removed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (run_id, stream),
  CONSTRAINT agent_run_logs_received_valid CHECK (received >= 0),
  CONSTRAINT agent_run_logs_truncated_flag CHECK (truncated IN (0, 1))
) WITHOUT ROWID;

-- Um pedaco: `disk_offset`/`disk_bytes` sao do arquivo de origem; o texto guardado e o que saiu de la ja tratado, entao
-- `text_bytes` (o tamanho dele) nao e o do arquivo.
CREATE TABLE agent_run_log_chunks (
  run_id TEXT NOT NULL,
  stream TEXT NOT NULL,
  disk_offset INTEGER NOT NULL,
  disk_bytes INTEGER NOT NULL,
  text TEXT NOT NULL,
  text_bytes INTEGER NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (run_id, stream, disk_offset),
  FOREIGN KEY (run_id, stream) REFERENCES agent_run_logs (run_id, stream) ON DELETE CASCADE,
  CONSTRAINT agent_run_log_chunks_offset_valid CHECK (disk_offset >= 0),
  CONSTRAINT agent_run_log_chunks_bytes_valid CHECK (disk_bytes > 0 AND text_bytes >= 0)
) WITHOUT ROWID;

-- O agendamento: a tarefa agendada e uma linha de `agents` (nome, instrucao em `config`) mais esta (ADR 0036). Cada vez
-- que roda e uma execucao com `agent_id`; no maximo uma fica aberta. `next_run_at` e o proximo instante devido (nulo: nao
-- ha mais, ou nao se calculou), `retry_at` e `attempt` guardam a nova tentativa pendente da execucao que falhou, e `meta`
-- e livre (a marca `mayHaveActed`, o que a tela precisa). Quem calcula os instantes e o `@repo/timeline`, fora daqui.
CREATE TABLE agent_schedules (
  agent_id TEXT PRIMARY KEY NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  project_id TEXT,
  schedule TEXT NOT NULL,
  next_run_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  retry_at TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  last_run_id TEXT REFERENCES agent_runs (id) ON DELETE SET NULL,
  last_run_at TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT agent_schedules_schedule_json CHECK (json_valid(schedule)),
  CONSTRAINT agent_schedules_meta_json CHECK (json_valid(meta)),
  CONSTRAINT agent_schedules_enabled_flag CHECK (enabled IN (0, 1)),
  CONSTRAINT agent_schedules_attempt_valid CHECK (attempt >= 0)
);
CREATE INDEX agent_schedules_user_idx ON agent_schedules (user_id, created_at, agent_id);
CREATE INDEX agent_schedules_due_idx ON agent_schedules (next_run_at) WHERE enabled = 1 AND next_run_at IS NOT NULL;
CREATE INDEX agent_schedules_retry_idx ON agent_schedules (retry_at) WHERE enabled = 1 AND retry_at IS NOT NULL;
