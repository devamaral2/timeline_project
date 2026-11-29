-- A descricao do projeto, escrita pela pessoa nos detalhes dele. Vazia no que ja existe.
ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000);

-- As tarefas de um projeto, da mexida mais recentemente para a mais antiga.
CREATE INDEX tasks_project_idx ON tasks (user_id, project_id, updated_at) WHERE kind <> 'step' AND deleted_at IS NULL;
