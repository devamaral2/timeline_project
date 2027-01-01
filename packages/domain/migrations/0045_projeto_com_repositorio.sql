-- A origem do codigo de um projeto (ADR 0103): o repositorio do GitHub, `dono/nome` em minusculas, que a pessoa liga ao projeto. E
-- so um dado do projeto e nao libera nada: a permissao do agente continua em `external_write_permissions` (ADR 0095).
ALTER TABLE projects ADD COLUMN repository TEXT
  CHECK (repository IS NULL OR (repository = lower(repository) AND repository LIKE '_%/_%' AND length(repository) <= 140));

-- Os ids dos projetos que tem uma pasta neste computador, como o app dele os conta: nunca o caminho (ADR 0102).
ALTER TABLE machines ADD COLUMN linked_projects TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(linked_projects) AND json_type(linked_projects) = 'array');
