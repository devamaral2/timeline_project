-- A sessao do agente pi (spec #321, ADR 0038): cada entrada da sessao vira uma entrada `session` da tarefa dona, que
-- nunca se altera, como o pi ja trata o JSONL dele. O tipo novo entra no CHECK `task_entries_kind_valid`; o SQLite nao
-- altera CHECK, entao a tabela e reconstruida (as chaves estrangeiras estao desligadas no runner, e nenhuma tabela
-- aponta para `task_entries`). O indice volta junto, com um segundo so para a leitura da sessao.
CREATE TABLE task_entries_new (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  role TEXT,
  content TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CONSTRAINT task_entries_kind_valid CHECK (kind IN ('message', 'thought', 'trace', 'result', 'input', 'session')),
  CONSTRAINT task_entries_role_only_in_message CHECK ((kind = 'message') = (role IS NOT NULL)),
  CONSTRAINT task_entries_role_valid CHECK (role IS NULL OR role IN ('user', 'agent')),
  -- O trace guarda so numeros e codigos, em `data`: nunca texto do usuario.
  CONSTRAINT task_entries_trace_without_text CHECK (kind <> 'trace' OR content IS NULL),
  CONSTRAINT task_entries_data_object CHECK (json_valid(data) AND json_type(data) = 'object')
);
INSERT INTO task_entries_new (id, task_id, user_id, kind, role, content, data, created_at)
  SELECT id, task_id, user_id, kind, role, content, data, created_at FROM task_entries;
DROP TABLE task_entries;
ALTER TABLE task_entries_new RENAME TO task_entries;
CREATE INDEX task_entries_task_idx ON task_entries (task_id, id);
-- A sessao de uma tarefa, na ordem em que o pi finalizou cada entrada.
CREATE INDEX task_entries_session_idx ON task_entries (task_id, id) WHERE kind = 'session';
