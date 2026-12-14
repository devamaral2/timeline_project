-- Cinco status de tarefa de pessoa (spec .scratch/tarefas-status, ADR 0047). Saem `toDefine`, `doing`, `inHold` e `missed`;
-- entra `reserved` (Reservada: a tarefa guardada para depois, que nunca tem data). Sem status segue sendo a tarefa de
-- referencia. O dono decidiu: toda tarefa com um status antigo (`todo`, `toDefine`, `doing`, `inHold`, `missed`), as `todo`
-- inclusive, vira `reserved`, sem as datas (`started_at`, `estimated_finish_at`) e sem lembretes (`notify_offsets_minutes`
-- vazio). Uma ocorrencia de serie fica solta da serie (`recurrence_detached = 1`) mas conserva `recurrence_id` e
-- `occurrence_on`, e e isso que impede a serie de recriar o dia (`tasks_recurrence_occurrence_unique`, e a marca d'agua da
-- materializacao). `done`, `cancel` e as tarefas sem status ficam como estao.
--
-- `tasks` e reconstruida porque o SQLite nao altera CHECK: `tasks_status_valid` passa a aceitar so
-- NULL/'todo'/'reserved'/'done'/'cancel', e `tasks_long_running_shape` perde o `status <> 'missed'`. As chaves
-- estrangeiras estao desligadas no runner (como na 0020): o `DROP` nao cascateia, as tabelas filhas seguem apontando para o
-- nome `tasks`, e o `foreign_key_check` do runner confere o resto. Esta migration nao e repetivel.

-- O molde de uma serie guarda um status: um status antigo no molde faria a serie gerar tarefas invalidas. Os que saem
-- viram `todo` (uma ocorrencia reservada nao teria data, e a serie existe para gerar tarefas com data).
UPDATE recurrences SET template = json_set(template, '$.status', 'todo')
  WHERE json_extract(template, '$.status') IN ('toDefine', 'doing', 'inHold', 'missed');

CREATE TABLE tasks_new (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  user_id TEXT NOT NULL,
  -- Sem cascade: um projeto com tarefas nao se apaga.
  project_id TEXT NOT NULL REFERENCES projects (id),
  kind TEXT NOT NULL,
  status TEXT,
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
  -- A execucao de agente (no `agents.db`, logico: sem chave estrangeira) que criou a linha, e a chave de idempotencia.
  created_by_run_id TEXT
    CHECK (created_by_run_id IS NULL OR length(created_by_run_id) BETWEEN 1 AND 200),
  idempotency_key TEXT
    CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200),
  CONSTRAINT tasks_revision_min CHECK (revision >= 1),
  CONSTRAINT tasks_priority_valid CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
  CONSTRAINT tasks_kind_valid CHECK (kind IN ('common', 'meal', 'sleep', 'training')),
  CONSTRAINT tasks_status_valid CHECK (
    status IS NULL OR status IN ('todo', 'reserved', 'done', 'cancel')
  ),
  CONSTRAINT tasks_long_running_shape CHECK (
    NOT long_running OR (status IS NOT NULL AND recurrence_id IS NULL)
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
  CONSTRAINT tasks_location_filled CHECK (location IS NULL OR trim(location) <> ''),
  CONSTRAINT tasks_location_length CHECK (location IS NULL OR length(location) <= 300),
  CONSTRAINT tasks_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);

-- Os status antigos viram `reserved` sem data e sem lembrete; o resto passa como esta.
INSERT INTO tasks_new (id, revision, user_id, project_id, kind, status, priority, name, description, location, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at, created_by_run_id, idempotency_key)
  SELECT id, revision, user_id, project_id, kind,
    CASE WHEN status IN ('todo', 'toDefine', 'doing', 'inHold', 'missed') THEN 'reserved' ELSE status END,
    priority, name, description, location,
    CASE WHEN status IN ('todo', 'toDefine', 'doing', 'inHold', 'missed') THEN NULL ELSE started_at END,
    CASE WHEN status IN ('todo', 'toDefine', 'doing', 'inHold', 'missed') THEN NULL ELSE estimated_finish_at END,
    finished_at,
    CASE WHEN status IN ('todo', 'toDefine', 'doing', 'inHold', 'missed') THEN '[]' ELSE notify_offsets_minutes END,
    recurrence_id, occurrence_on,
    CASE WHEN status IN ('todo', 'toDefine', 'doing', 'inHold', 'missed') AND recurrence_id IS NOT NULL THEN 1 ELSE recurrence_detached END,
    long_running, data, created_at, updated_at, deleted_at, created_by_run_id, idempotency_key
  FROM tasks;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

-- Os indices de `tasks` voltam como estavam na 0020.
-- Agenda: sem tarefas longas e sem apagadas.
CREATE INDEX tasks_agenda_idx ON tasks (user_id, started_at, id)
  WHERE started_at IS NOT NULL AND NOT long_running AND deleted_at IS NULL;
-- Lista de tarefas: tudo o que tem status.
CREATE INDEX tasks_tracked_idx ON tasks (user_id, status, coalesce(started_at, estimated_finish_at), id)
  WHERE status IS NOT NULL AND deleted_at IS NULL;
-- Todas as tarefas vivas: agente de consulta e busca por nome.
CREATE INDEX tasks_user_live_idx ON tasks (user_id, id) WHERE deleted_at IS NULL;
-- A garantia de idempotencia da materializacao, sem filtro de apagados: a ocorrencia apagada continua ocupando o dia.
CREATE UNIQUE INDEX tasks_recurrence_occurrence_unique ON tasks (recurrence_id, occurrence_on)
  WHERE recurrence_id IS NOT NULL;
CREATE INDEX tasks_project_idx ON tasks (user_id, project_id, updated_at) WHERE deleted_at IS NULL;
-- Da 0019: a chave de idempotencia e unica por usuario e so vale onde existe; a proveniencia procura pelo id da execucao.
CREATE UNIQUE INDEX tasks_idempotency_key_unique ON tasks (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX tasks_created_by_run_idx ON tasks (created_by_run_id)
  WHERE created_by_run_id IS NOT NULL;
