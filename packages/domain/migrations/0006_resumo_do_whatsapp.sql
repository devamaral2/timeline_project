-- O resumo das conversas do WhatsApp e um artefato do tipo `whatsapp_summary`: o mesmo dado da nota (um texto em
-- markdown), como as noticias e o resumo de e-mail. O unico efeito no esquema e o tipo novo no CHECK
-- `artifacts_type_valid`; o SQLite nao altera CHECK, entao a tabela e reconstruida (as chaves estrangeiras estao
-- desligadas no runner, e o DROP nao apaga as linhas filhas).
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
  CONSTRAINT artifacts_revision_min CHECK (revision >= 1),
  CONSTRAINT artifacts_schema_version_min CHECK (schema_version >= 1),
  CONSTRAINT artifacts_type_valid CHECK (type IN ('text', 'news', 'email_summary', 'whatsapp_summary', 'youtube_transcript', 'food',
    'sleep', 'training', 'workout', 'skill', 'agent', 'router')),
  CONSTRAINT artifacts_global_only_catalog CHECK (user_id IS NOT NULL OR type IN ('food', 'workout')),
  CONSTRAINT artifacts_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);

INSERT INTO artifacts_new (id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model, project_id)
  SELECT id, revision, user_id, type, schema_version, name, data, derived, created_at, updated_at, deleted_at, model, project_id FROM artifacts;
DROP TABLE artifacts;
ALTER TABLE artifacts_new RENAME TO artifacts;

CREATE INDEX artifacts_user_type_recent_idx ON artifacts (user_id, type, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL AND NOT derived;
CREATE INDEX artifacts_global_idx ON artifacts (type, name) WHERE user_id IS NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX artifacts_workout_code_unique ON artifacts (data ->> 'code')
  WHERE type = 'workout' AND user_id IS NULL;
-- Um arquivo de skill ou de agente por caminho (ADR 0005).
CREATE UNIQUE INDEX artifacts_agent_file_unique ON artifacts (user_id, data ->> 'path')
  WHERE type IN ('skill', 'agent') AND deleted_at IS NULL;
CREATE INDEX artifacts_project_idx ON artifacts (project_id);
