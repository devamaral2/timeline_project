-- A execucao do agente que criou o projeto (ADR 0061), como `created_by_run_id` das tarefas e dos artefatos (0019). Nulo no
-- projeto que a pessoa criou, nos que nascem sozinhos (`diario`, `Geral`) e nos de antes. So rotula: sem chave estrangeira,
-- a execucao mora no `agents.db`.
ALTER TABLE projects ADD COLUMN created_by_run_id TEXT;
