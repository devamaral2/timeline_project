-- A skill que a pessoa escreve no app (ADR 0110) nao vem de repositorio nenhum: `source`, `path`, `commit_sha` e `tree_sha` ficam
-- vazios, os quatro juntos. O SQLite nao altera CHECK, entao `person_skills` e reconstruida; nenhuma linha muda.
CREATE TABLE person_skills_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 1024),
  source TEXT NOT NULL,
  path TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  tree_sha TEXT NOT NULL,
  only_when_asked INTEGER NOT NULL CHECK (only_when_asked IN (0, 1)),
  needs_computer INTEGER NOT NULL CHECK (needs_computer IN (0, 1)),
  files TEXT NOT NULL CHECK (json_valid(files) AND json_type(files) = 'object'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT person_skills_origin CHECK (
    (source <> '' AND length(commit_sha) = 40 AND length(tree_sha) = 40) OR (source = '' AND path = '' AND commit_sha = '' AND tree_sha = '')
  )
);

INSERT INTO person_skills_new (id, user_id, name, description, source, path, commit_sha, tree_sha, only_when_asked, needs_computer, files, created_at, updated_at)
  SELECT id, user_id, name, description, source, path, commit_sha, tree_sha, only_when_asked, needs_computer, files, created_at, updated_at FROM person_skills;
DROP TABLE person_skills;
ALTER TABLE person_skills_new RENAME TO person_skills;

CREATE UNIQUE INDEX person_skills_name_unique ON person_skills (user_id, name);
