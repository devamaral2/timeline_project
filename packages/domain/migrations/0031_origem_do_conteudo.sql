-- De onde veio o conteudo (spec #534, #539, ADR 0082): 'person' (a pessoa escreveu), 'model' (um agente, sem ler nada de fora)
-- ou 'tool' (um agente depois de ler algo de fora ou um registro que ja era 'tool'). A regra de quem muda a classe mora no
-- dominio e nos escritores; a coluna so guarda. A serie tambem a guarda: as ocorrencias que nascem depois a herdam.
ALTER TABLE tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool'));
ALTER TABLE artifacts ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool'));
ALTER TABLE recurrences ADD COLUMN origin TEXT NOT NULL DEFAULT 'person' CHECK (origin IN ('person', 'model', 'tool'));

-- O que ja existe: 'model' quando tem execucao de criacao. A serie nao guarda a execucao; a primeira ocorrencia dela, sim
-- (e a ancora do reenvio do agente), e as outras ocorrencias dela vao junto.
UPDATE tasks SET origin = 'model' WHERE created_by_run_id IS NOT NULL;
UPDATE artifacts SET origin = 'model' WHERE created_by_run_id IS NOT NULL;
UPDATE recurrences SET origin = 'model'
  WHERE EXISTS (SELECT 1 FROM tasks WHERE tasks.recurrence_id = recurrences.id AND tasks.created_by_run_id IS NOT NULL);
UPDATE tasks SET origin = 'model' WHERE recurrence_id IN (SELECT id FROM recurrences WHERE origin = 'model');
