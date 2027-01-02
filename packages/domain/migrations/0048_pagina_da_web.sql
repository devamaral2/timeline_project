-- A pagina guardada pela extensao e um artefato do tipo `web_page`, e nao uma nota. O SQLite nao altera CHECK, entao
-- `artifacts` e reconstruida como na 0030, agora com a `origin` da 0031.
CREATE TABLE artifacts_new (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  -- Nulo e o catalogo global (exercicios e alimentos).
  user_id TEXT,
  type TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  derived INTEGER NOT NULL DEFAULT 0 CHECK (derived IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT,
  model TEXT CHECK (model IS NULL OR (json_valid(model) AND json_type(model) = 'object')),
  project_id TEXT REFERENCES projects (id),
  created_by_run_id TEXT CHECK (created_by_run_id IS NULL OR length(created_by_run_id) BETWEEN 1 AND 200),
  idempotency_key TEXT CHECK (idempotency_key IS NULL OR (user_id IS NOT NULL AND length(idempotency_key) BETWEEN 1 AND 200)),
  bookmarked_at TEXT CHECK (bookmarked_at IS NULL OR user_id IS NOT NULL),
  origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool')),
  CONSTRAINT artifacts_revision_min CHECK (revision >= 1),
  CONSTRAINT artifacts_schema_version_min CHECK (schema_version >= 1),
  CONSTRAINT artifacts_type_valid CHECK (type IN ('text', 'news', 'email_summary', 'whatsapp_summary', 'youtube_transcript',
    'web_page', 'food', 'sleep', 'training', 'workout', 'walking_running', 'treadmill', 'free_training', 'custom', 'skill', 'agent', 'router')),
  CONSTRAINT artifacts_global_only_catalog CHECK (user_id IS NOT NULL OR type IN ('food', 'workout')),
  CONSTRAINT artifacts_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);

INSERT INTO artifacts_new (id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model,
    project_id, created_by_run_id, idempotency_key, bookmarked_at, origin)
  SELECT id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model,
    project_id, created_by_run_id, idempotency_key, bookmarked_at, origin FROM artifacts;
DROP TABLE artifacts;
ALTER TABLE artifacts_new RENAME TO artifacts;

CREATE INDEX artifacts_user_type_recent_idx ON artifacts (user_id, type, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL AND NOT derived;
CREATE INDEX artifacts_global_idx ON artifacts (type, name) WHERE user_id IS NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX artifacts_workout_code_unique ON artifacts (data ->> 'code')
  WHERE type = 'workout' AND user_id IS NULL;
CREATE UNIQUE INDEX artifacts_agent_file_unique ON artifacts (user_id, data ->> 'path')
  WHERE type IN ('skill', 'agent') AND deleted_at IS NULL;
CREATE INDEX artifacts_project_idx ON artifacts (project_id);
CREATE UNIQUE INDEX artifacts_idempotency_key_unique ON artifacts (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX artifacts_created_by_run_idx ON artifacts (created_by_run_id)
  WHERE created_by_run_id IS NOT NULL;
CREATE INDEX artifacts_user_bookmarked_idx ON artifacts (user_id, bookmarked_at DESC, id DESC)
  WHERE bookmarked_at IS NOT NULL AND deleted_at IS NULL AND NOT derived;
CREATE INDEX artifacts_custom_type_idx ON artifacts (data ->> 'typeId')
  WHERE type = 'custom' AND deleted_at IS NULL;

-- O que ja foi guardado muda de tipo junto: a nota da Leitura diaria que abre com a linha da fonte. O dado e o mesmo e a
-- data de alteracao fica, para a lista nao mudar de ordem. A nota que ainda e a transcricao de um video segue nota: as
-- telas a reconhecem pela linha da fonte.
UPDATE artifacts
SET type = 'web_page'
WHERE type = 'text'
  AND data ->> 'body' LIKE 'Fonte: [%](http%'
  AND data ->> 'body' NOT LIKE 'Fonte: [YouTube](%'
  AND EXISTS (
    SELECT 1 FROM task_artifact_relation
    JOIN tasks ON tasks.id = task_artifact_relation.task_id
    WHERE task_artifact_relation.artifact_id = artifacts.id AND tasks.user_id = artifacts.user_id
      -- O nome sem acento e sem caixa, como a porta da leitura o reconhece; `lower` so muda as letras sem acento.
      AND replace(replace(replace(lower(trim(tasks.name)), 'Á', 'a'), 'á', 'a'), '  ', ' ') = 'leitura diaria'
  );
