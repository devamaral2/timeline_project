-- As skills que a pessoa instala do GitHub (ADR 0097). `files` guarda os textos da versao em `commit_sha` (um objeto do caminho ao
-- texto, com o `SKILL.md`): a skill nao muda sozinha quando o repositorio muda, e `tree_sha` diz se a pasta dela mudou. O nome e unico por pessoa, porque e por ele que o
-- agente a chama.
CREATE TABLE person_skills (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 1024),
  source TEXT NOT NULL,
  path TEXT NOT NULL,
  commit_sha TEXT NOT NULL CHECK (length(commit_sha) = 40),
  tree_sha TEXT NOT NULL CHECK (length(tree_sha) = 40),
  only_when_asked INTEGER NOT NULL CHECK (only_when_asked IN (0, 1)),
  needs_computer INTEGER NOT NULL CHECK (needs_computer IN (0, 1)),
  files TEXT NOT NULL CHECK (json_valid(files) AND json_type(files) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX person_skills_name_unique ON person_skills (user_id, name);

-- As instaladas que cada agente usa, pelo id. Nenhuma liga sozinha.
ALTER TABLE person_agents ADD COLUMN skills TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(skills) AND json_type(skills) = 'array' AND (kind = 'receiver' OR skills = '[]'));
