-- Contracao do trabalho de agente em `app.db` (spec #346, ticket #354, ADR 0038). Desde a virada, o trabalho de agente
-- (conversas, pedidos, execucoes agendadas, deploy, conteudo guardado, filas) mora no `agents.db` (`agent_runs`,
-- `agent_conversations`, `agent_schedules`). Esta migration APAGA, de forma PERMANENTE, o que ficou aqui de antes:
-- o dono autorizou ("pode apagar": fase de desenvolvimento, sem dados de producao). A copia automatica do runner
-- (`<arquivo>.antes-de-0020...sqlite`) e a unica volta.
--
-- O QUE E APAGADO
--   * toda linha de `tasks` com `actor = 'agent'`, de qualquer tipo (request, chat, save_content,
--     save_content_with_transcription, search_request, build_request, inquiry_request, review_request, cron, cron_run,
--     deploy, step) e em qualquer status, apagada logicamente ou nao;
--   * as relacoes que tocam essas tarefas, em QUALQUER ponta: `task_task_relation` (do agente ou para o agente),
--     `task_artifact_relation` e `task_tags` delas;
--   * as tabelas inteiras, com as linhas: `task_entries` (mensagens, pensamentos, trace, resultado), `jobs` (a fila
--     antiga), `local_chats`, `deploy_runs`, `deploy_step_logs` e `deploy_log_chunks`.
--
-- O QUE FICA
--   * toda tarefa de pessoa (`actor = 'human'`), com todos os campos, inclusive `created_by_run_id` e `idempotency_key`;
--   * as relacoes e etiquetas entre tarefas e artefatos de pessoa, e as series de recorrencia;
--   * TODOS os artefatos (`artifacts`), inclusive os que um agente criou (`created_by_run_id`) e os que so uma tarefa de
--     agente apagada ligava: artefato e conteudo do usuario;
--   * projetos, etiquetas, `idempotency_keys` e o resto do esquema.
--
-- `tasks` e reconstruida (o SQLite nao altera CHECK): sem `actor` e sem `situation`, so com os tipos e os status de
-- pessoa. As chaves estrangeiras estao desligadas no runner, entao `DELETE` e `DROP` NAO cascateiam: os filhos sao
-- apagados aqui, um por um, antes de a tabela mae ser reconstruida. O `foreign_key_check` do runner confere o resto.
-- Esta migration NAO e repetivel: o runner a registra e nunca a roda de novo, e num banco ja contraido ela falharia (a
-- coluna `actor` e as tabelas apagadas nao existem mais, e de proposito nao ha `IF EXISTS` a esconder o erro). Ela so roda
-- uma vez, no banco que ainda tem o esquema da 0019.

-- 1) Os filhos das tarefas de agente.
DELETE FROM task_tags WHERE task_id IN (SELECT id FROM tasks WHERE actor = 'agent');
DELETE FROM task_task_relation
  WHERE from_task_id IN (SELECT id FROM tasks WHERE actor = 'agent')
     OR to_task_id IN (SELECT id FROM tasks WHERE actor = 'agent');
DELETE FROM task_artifact_relation WHERE task_id IN (SELECT id FROM tasks WHERE actor = 'agent');

-- 2) As tabelas do trabalho de agente, com todas as linhas (os indices saem junto). Os filhos primeiro.
DROP TABLE deploy_log_chunks;
DROP TABLE deploy_step_logs;
DROP TABLE deploy_runs;
DROP TABLE local_chats;
DROP TABLE jobs;
DROP TABLE task_entries;

-- 3) `tasks` so com o que a pessoa usa. Leva `created_by_run_id` e `idempotency_key` da 0019.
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
    status IS NULL OR status IN ('todo', 'toDefine', 'doing', 'inHold', 'done', 'cancel', 'missed')
  ),
  CONSTRAINT tasks_long_running_shape CHECK (
    NOT long_running OR (status IS NOT NULL AND status <> 'missed' AND recurrence_id IS NULL)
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

-- So as tarefas de pessoa entram; as de agente ficam para tras (e para o `DROP` logo abaixo).
INSERT INTO tasks_new (id, revision, user_id, project_id, kind, status, priority, name, description, location, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at, created_by_run_id, idempotency_key)
  SELECT id, revision, user_id, project_id, kind, status, priority, name, description, location, started_at, estimated_finish_at, finished_at, notify_offsets_minutes, recurrence_id, occurrence_on, recurrence_detached, long_running, data, created_at, updated_at, deleted_at, created_by_run_id, idempotency_key
  FROM tasks WHERE actor = 'human';
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;

-- Os indices de `tasks` voltam, sem o das tarefas de agente (`tasks_requests_idx`) e sem o filtro por tipo e por
-- executor, que agora so tem um valor.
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
