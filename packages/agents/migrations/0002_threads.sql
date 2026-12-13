-- A thread: o fio a que toda execucao pertence (ADR 0045). A conversa de chat, a sessao local, a tarefa agendada (a
-- rotina) e a execucao avulsa (voz, edicao, deploy...) sao threads; uma execucao disparada por outra (o calculo de um
-- alimento criado por um turno de chat) entra na thread da que a causou. A thread guarda o que a pessoa decide
-- (`situation`) e o projeto; o status que ela mostra e o da ultima execucao (lido, nunca copiado).
--
-- `project_id` e logico (o projeto mora em outro banco) e e obrigatorio para quem cria (a API resolve o padrao); a coluna
-- aceita nulo so porque uma migration do agents.db nao enxerga o app.db: a linha antiga sem projeto recebe o padrao quando a
-- API a le. A conversa de chat ou local mantem o mesmo id da thread (o `requestId` e o `sessionId` dos clientes seguem
-- valendo); a execucao avulsa antiga, o id dela; a rotina, o id do agente.
CREATE TABLE agent_threads (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  -- `chat` e `local` tem uma `agent_conversations` com o mesmo id; `routine` e a tarefa agendada de um agente; `run` e a
  -- execucao avulsa.
  kind TEXT NOT NULL DEFAULT 'run',
  title TEXT,
  project_id TEXT,
  -- A decisao da pessoa: `awaiting_review` (Aguardando revisao), `reserved` (Reservados), `routines` (Rotinas) e `finished`
  -- (Finalizadas). Nulo: a thread comum, sem situacao.
  situation TEXT,
  -- O agente da rotina: uma thread por tarefa agendada.
  routine_agent_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT agent_threads_kind_valid CHECK (kind IN ('chat', 'local', 'run', 'routine')),
  CONSTRAINT agent_threads_situation_valid CHECK (situation IS NULL OR situation IN ('awaiting_review', 'reserved', 'routines', 'finished'))
);
CREATE INDEX agent_threads_user_idx ON agent_threads (user_id, updated_at DESC, id DESC);
CREATE INDEX agent_threads_situation_idx ON agent_threads (user_id, situation) WHERE situation IS NOT NULL;
CREATE INDEX agent_threads_project_idx ON agent_threads (user_id, project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX agent_threads_routine_unique ON agent_threads (user_id, routine_agent_id) WHERE routine_agent_id IS NOT NULL;

-- A execucao pertence a uma thread. O SQLite nao acrescenta `NOT NULL REFERENCES` a uma tabela com dados, entao a coluna
-- nasce nula, o que ja existe e preenchido aqui mesmo, e dois gatilhos recusam a execucao sem thread dai em diante.
ALTER TABLE agent_runs ADD COLUMN thread_id TEXT REFERENCES agent_threads (id) ON DELETE CASCADE;
CREATE INDEX agent_runs_thread_idx ON agent_runs (thread_id, created_at DESC, id DESC);

-- Os dados de antes. 1. A conversa vira a thread de mesmo id; a escolha de revisao que ela guardava (`situation`, ou as
-- chaves `bookmarked` e `skipReview` ligadas pela pessoa) vira a situacao da thread: Para revisar -> Aguardando revisao, Guardada
-- -> Reservados; Revisada era o padrao e nao e situacao.
INSERT INTO agent_threads (id, user_id, kind, title, project_id, situation, created_at, updated_at)
SELECT id, user_id, kind, title, project_id,
  CASE COALESCE(
    json_extract(meta, '$.situation'),
    CASE WHEN json_extract(meta, '$.bookmarked') = 1 THEN 'bookmarked' WHEN json_extract(meta, '$.skipReview') = 0 THEN 'to_review' END
  ) WHEN 'to_review' THEN 'awaiting_review' WHEN 'bookmarked' THEN 'reserved' END,
  created_at, updated_at
FROM agent_conversations;
UPDATE agent_runs SET thread_id = conversation_id WHERE conversation_id IS NOT NULL;

-- 2. Cada tarefa agendada e uma rotina: uma thread com o id do agente, e as execucoes dela entram nela.
INSERT INTO agent_threads (id, user_id, kind, title, project_id, situation, routine_agent_id, created_at, updated_at)
SELECT s.agent_id, s.user_id, 'routine', a.name, s.project_id, 'routines', s.agent_id, s.created_at, s.updated_at
FROM agent_schedules s JOIN agents a ON a.id = s.agent_id;
UPDATE agent_runs SET thread_id = agent_id
WHERE thread_id IS NULL AND agent_id IN (SELECT agent_id FROM agent_schedules);

-- 3. O resto e avulso: uma thread por execucao, com o id dela. O titulo e o pedido (ou o titulo que a execucao guardou), e a
-- situacao que a pessoa deu a execucao e a da thread.
INSERT INTO agent_threads (id, user_id, kind, title, project_id, situation, created_at, updated_at)
SELECT id, user_id, 'run',
  substr(trim(COALESCE(
    json_extract(payload, '$.prompt'), json_extract(payload, '$.text'), json_extract(payload, '$.request'),
    json_extract(payload, '$.transcript'), json_extract(meta, '$.title'), kind
  )), 1, 80),
  project_id,
  CASE json_extract(meta, '$.situation') WHEN 'to_review' THEN 'awaiting_review' WHEN 'bookmarked' THEN 'reserved' END,
  created_at, updated_at
FROM agent_runs WHERE thread_id IS NULL;
UPDATE agent_runs SET thread_id = id WHERE thread_id IS NULL;

CREATE TRIGGER agent_runs_thread_required_insert BEFORE INSERT ON agent_runs WHEN NEW.thread_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'agent_runs.thread_id is required');
END;
CREATE TRIGGER agent_runs_thread_required_update BEFORE UPDATE OF thread_id ON agent_runs WHEN NEW.thread_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'agent_runs.thread_id is required');
END;
