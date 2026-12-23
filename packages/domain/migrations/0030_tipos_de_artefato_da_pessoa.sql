-- Os tipos de artefato que a pessoa cria (ADR 0074). `artifact_types` guarda os campos e o layout de cada tipo; o registro
-- e um artefato `custom`, cujo `data` e `{typeId, values}`. `created_by_run_id` e `idempotency_key` seguem a 0019.
CREATE TABLE artifact_types (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  hue REAL NOT NULL CHECK (hue >= 0 AND hue < 360),
  fields TEXT NOT NULL CHECK (json_valid(fields) AND json_type(fields) = 'array'),
  layout TEXT NOT NULL CHECK (json_valid(layout) AND json_type(layout) = 'array'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by_run_id TEXT CHECK (created_by_run_id IS NULL OR length(created_by_run_id) BETWEEN 1 AND 200),
  idempotency_key TEXT CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX artifact_types_user_name_unique ON artifact_types (user_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX artifact_types_idempotency_key_unique ON artifact_types (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- `custom` entra no CHECK do tipo. O SQLite nao altera CHECK, entao `artifacts` e reconstruida como na 0017, agora com as
-- colunas da 0019 e da 0022.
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
  CONSTRAINT artifacts_revision_min CHECK (revision >= 1),
  CONSTRAINT artifacts_schema_version_min CHECK (schema_version >= 1),
  CONSTRAINT artifacts_type_valid CHECK (type IN ('text', 'news', 'email_summary', 'whatsapp_summary', 'youtube_transcript', 'food',
    'sleep', 'training', 'workout', 'walking_running', 'treadmill', 'free_training', 'custom', 'skill', 'agent', 'router')),
  CONSTRAINT artifacts_global_only_catalog CHECK (user_id IS NOT NULL OR type IN ('food', 'workout')),
  CONSTRAINT artifacts_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);

INSERT INTO artifacts_new (id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model,
    project_id, created_by_run_id, idempotency_key, bookmarked_at)
  SELECT id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model,
    project_id, created_by_run_id, idempotency_key, bookmarked_at FROM artifacts;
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
