-- Todo artefato com dono fica num projeto, como a tarefa (ADR 0028). A coluna aceita nulo porque o artefato global
-- (alimento e exercicio sem dono) nao tem projeto, e porque o SQLite so aceita REFERENCES num ADD COLUMN assim; quem
-- garante o projeto do artefato com dono e a gravacao.
ALTER TABLE artifacts ADD COLUMN project_id TEXT REFERENCES projects (id);

-- O `diario` de quem tem artefato e ainda nao tem nenhum projeto. O id tem a forma de um ULID: o `0` da frente mais 25
-- caracteres hexadecimais, todos do alfabeto dele.
INSERT INTO projects (id, user_id, name, personal)
SELECT '0' || substr(hex(randomblob(13)), 1, 25), owners.user_id, 'diario', 1
FROM (SELECT DISTINCT user_id FROM artifacts WHERE user_id IS NOT NULL) AS owners
WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.user_id = owners.user_id AND p.personal);

-- O que ja existe segue a regra de quem nasce: o projeto da primeira tarefa que o criou e, sem ela, o `diario`.
UPDATE artifacts
SET project_id = coalesce(
  (SELECT t.project_id FROM task_artifact_relation r JOIN tasks t ON t.id = r.task_id
   WHERE r.artifact_id = artifacts.id AND r.relation = 'creates' AND t.user_id = artifacts.user_id
     AND t.deleted_at IS NULL
   ORDER BY t.created_at, t.id LIMIT 1),
  (SELECT p.id FROM projects p WHERE p.user_id = artifacts.user_id AND p.personal)
)
WHERE user_id IS NOT NULL;

CREATE INDEX artifacts_project_idx ON artifacts (project_id);
