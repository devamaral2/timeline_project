-- A tarefa de deploy (spec #249, ADR 0031): uma tarefa de agente do tipo `deploy` por execucao do pipeline local, criada e
-- mantida pelo relato dele. Fica fora da agenda e nunca tem situacao (ADR 0021 e 0023), como `save_content`. O tipo novo
-- entra em tres lugares do esquema: o CHECK `tasks_kind_matches_actor`, o CHECK `tasks_situation_shape` e o indice da
-- agenda. O SQLite nao altera CHECK, entao a tabela e reconstruida (as chaves estrangeiras estao desligadas no runner, e o
-- DROP nao apaga as linhas filhas), e os SEIS indices de `tasks` voltam junto com ela.
CREATE TABLE tasks_new (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  user_id TEXT NOT NULL,
  -- Sem cascade: um projeto com tarefas nao se apaga.
  project_id TEXT NOT NULL REFERENCES projects (id),
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT,
  situation TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT,
  started_at TEXT,
  estimated_finish_at TEXT,
  finished_at TEXT,
  notify_offsets_minutes TEXT NOT NULL DEFAULT '[]',
  -- `set null`: apagar a regra nao apaga o que ja aconteceu.
  recurrence_id TEXT REFERENCES recurrences (id) ON DELETE SET NULL,
  occurrence_on TEXT,
  recurrence_detached INTEGER NOT NULL DEFAULT 0 CHECK (recurrence_detached IN (0, 1)),
  long_running INTEGER NOT NULL DEFAULT 0 CHECK (long_running IN (0, 1)),
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT,
  CONSTRAINT tasks_revision_min CHECK (revision >= 1),
  CONSTRAINT tasks_actor_valid CHECK (actor IN ('human', 'agent')),
  CONSTRAINT tasks_priority_valid CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
  CONSTRAINT tasks_kind_matches_actor CHECK (
    (actor = 'human' AND kind IN ('common', 'meal', 'sleep', 'training'))
    OR (actor = 'agent' AND kind IN ('request', 'save_content', 'save_content_with_transcription', 'search_request',
      'build_request', 'inquiry_request', 'review_request', 'cron', 'chat', 'deploy', 'step'))
  ),
  CONSTRAINT tasks_status_matches_actor CHECK (
    (actor = 'human' AND (status IS NULL OR status IN ('todo', 'toDefine', 'doing', 'inHold', 'done', 'cancel', 'missed')))
    OR (actor = 'agent' AND status IS NOT NULL AND status IN ('preparing', 'queued', 'starting', 'running', 'waiting',
      'awaiting_transcription', 'completed', 'interrupted', 'failed', 'cancelled', 'rolled_back'))
  ),
  CONSTRAINT tasks_situation_valid CHECK (situation IS NULL OR situation IN ('to_review', 'reviewed', 'bookmarked')),
  CONSTRAINT tasks_situation_shape CHECK (
    situation IS NULL
    OR (actor = 'agent' AND kind NOT IN ('step', 'cron', 'save_content', 'save_content_with_transcription', 'deploy')
      AND status IN ('completed', 'interrupted', 'failed', 'cancelled', 'rolled_back'))
  ),
  CONSTRAINT tasks_long_running_shape CHECK (
    NOT long_running OR (actor = 'human' AND status IS NOT NULL AND status <> 'missed' AND recurrence_id IS NULL)
  ),
  CONSTRAINT tasks_notify_offsets_array CHECK (
    json_valid(notify_offsets_minutes) AND json_type(notify_offsets_minutes) = 'array'
  ),
  CONSTRAINT tasks_long_running_notify CHECK (
    NOT long_running OR estimated_finish_at IS NOT NULL OR json_array_length(notify_offsets_minutes) = 0
  ),
  CONSTRAINT tasks_block_span CHECK (
    long_running OR started_at IS NULL OR estimated_finish_at IS NULL
    OR (estimated_finish_at >= started_at AND julianday(estimated_finish_at) - julianday(started_at) <= 31)
  ),
  CONSTRAINT tasks_occurrence_requires_day CHECK (recurrence_id IS NULL OR occurrence_on IS NOT NULL),
  CONSTRAINT tasks_location_human CHECK (location IS NULL OR actor = 'human'),
  CONSTRAINT tasks_location_filled CHECK (location IS NULL OR trim(location) <> ''),
  CONSTRAINT tasks_location_length CHECK (location IS NULL OR length(location) <= 300),
  CONSTRAINT tasks_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);

INSERT INTO tasks_new (id, revision, user_id, project_id, actor, kind, status, situation, priority, name, description, location, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at)
  SELECT id, revision, user_id, project_id, actor, kind, status, situation, priority, name, description, location, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

-- Agenda: pessoa e agente, sem passos, sem conteudo guardado (ADR 0021), sem deploy (ADR 0031) e sem tarefas longas.
CREATE INDEX tasks_agenda_idx ON tasks (user_id, started_at, id)
  WHERE started_at IS NOT NULL AND NOT long_running
    AND kind NOT IN ('step', 'save_content', 'save_content_with_transcription', 'deploy') AND deleted_at IS NULL;
-- Lista de tarefas: tudo o que tem status, de pessoa e de agente, sem passos.
CREATE INDEX tasks_tracked_idx ON tasks (user_id, status, coalesce(started_at, estimated_finish_at), id)
  WHERE status IS NOT NULL AND kind <> 'step' AND deleted_at IS NULL;
-- Pedidos do usuario, do mais novo para o mais antigo.
CREATE INDEX tasks_requests_idx ON tasks (user_id, id DESC)
  WHERE actor = 'agent' AND kind <> 'step' AND deleted_at IS NULL;
-- Todas as tarefas vivas de pessoa: agente de consulta e busca por nome.
CREATE INDEX tasks_user_live_idx ON tasks (user_id, id) WHERE actor = 'human' AND deleted_at IS NULL;
-- A garantia de idempotencia da materializacao, sem filtro de apagados: a ocorrencia apagada continua ocupando o dia.
CREATE UNIQUE INDEX tasks_recurrence_occurrence_unique ON tasks (recurrence_id, occurrence_on)
  WHERE recurrence_id IS NOT NULL;
-- Criado na 0005; o DROP o levou junto.
CREATE INDEX tasks_project_idx ON tasks (user_id, project_id, updated_at) WHERE kind <> 'step' AND deleted_at IS NULL;

-- O estado da execucao do deploy: o instantaneo inteiro mais recente que o pipeline relatou (sessoes e etapas com estado e
-- tempos, status, conclusao, commit, mensagem e disparo). A chave e o usuario mais a identidade que o pipeline deu a
-- execucao; relatar de novo substitui `snapshot`. Apagar a tarefa apaga a execucao.
CREATE TABLE deploy_runs (
  user_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks (id) ON DELETE CASCADE,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot) AND json_type(snapshot) = 'object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, run_id)
);
