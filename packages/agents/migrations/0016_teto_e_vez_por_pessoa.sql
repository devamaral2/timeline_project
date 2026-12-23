-- Teto de execucoes abertas e vez por pessoa na fila.
-- `system_owned`: o job que o proprio sistema cria (varredura, tarefa agendada que dispara sozinha, passo seguinte de outro job) nao
-- e recusado pelo teto nem conta nele. `claimed_at`: quando um worker o pegou pela ultima vez; e por ele que a fila sabe ha
-- quanto tempo cada pessoa espera a vez.
ALTER TABLE agent_jobs ADD COLUMN system_owned INTEGER NOT NULL DEFAULT 0 CHECK (system_owned IN (0, 1));
ALTER TABLE agent_jobs ADD COLUMN claimed_at TEXT;
CREATE INDEX agent_jobs_open_idx ON agent_jobs (user_id) WHERE status IN ('queued', 'running');
CREATE INDEX agent_jobs_claimed_idx ON agent_jobs (user_id, claimed_at) WHERE claimed_at IS NOT NULL;
