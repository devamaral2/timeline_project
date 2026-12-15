-- A thread da tarefa agendada de uma vez (ADR 0045, emenda de 2026-12-13): enquanto nao disparou espera em Reservadas, e
-- quando disparou e terminou vira thread comum em Aguardando revisao. A migration 0002 pos TODA tarefa agendada em Rotinas,
-- entao as de uma vez que ja existiam ficaram la. Aqui elas vao para onde o servidor as poria hoje; a recorrente e o que
-- a pessoa ja decidiu (qualquer outra situacao) ficam como estao. Idempotente: so toca a de uma vez que ainda esta em Rotinas.
--
-- "Terminada" e a regra de `FINISHED` em `schedule-state.ts`: modo `once`, sem proximo instante nem nova tentativa, com uma
-- execucao feita, nenhuma aberta e a ultima nao e uma falha que o varredor ainda nao assentou. Aqui a execucao aberta so
-- conta como "ainda nao terminou" se for da agenda ou da nova tentativa: um "Executar agora" (`payload.trigger = 'manual'`,
-- que toma o lugar de `last_run_id`) aberto sobre um disparo original que ja acabou nao desfaz o fato de a tarefa ter
-- terminado. Sem execucao aberta, a regra e a de sempre.

-- 1. A que terminou: Aguardando revisao.
UPDATE agent_threads SET situation = 'awaiting_review'
WHERE situation = 'routines' AND routine_agent_id IN (
  SELECT s.agent_id FROM agent_schedules s
  WHERE json_extract(s.schedule, '$.mode') = 'once' AND s.next_run_at IS NULL AND s.retry_at IS NULL
    AND s.last_run_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = s.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running')
      AND coalesce(json_extract(r.payload, '$.trigger'), '') <> 'manual')
    AND (NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = s.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running'))
      OR EXISTS (SELECT 1 FROM agent_runs c WHERE c.agent_id = s.agent_id AND c.kind = 'scheduled-run' AND c.status IN ('succeeded', 'failed', 'cancelled')
        AND coalesce(json_extract(c.payload, '$.trigger'), '') <> 'manual'))
    AND NOT EXISTS (SELECT 1 FROM agent_runs l WHERE l.id = s.last_run_id AND l.status = 'failed'
      AND coalesce(json_extract(s.meta, '$.settledRunId'), '') <> l.id)
);

-- 2. O agendamento que terminou guarda a marca de que a promocao ja aconteceu (`meta.threadPromoted`): ela nao se repete,
-- entao uma execucao "Executar agora" que fechar depois nao desfaz a escolha da pessoa sobre a thread.
UPDATE agent_schedules SET meta = json_set(meta, '$."threadPromoted"', json('true'))
WHERE json_extract(schedule, '$.mode') = 'once' AND next_run_at IS NULL AND retry_at IS NULL AND last_run_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running')
    AND coalesce(json_extract(r.payload, '$.trigger'), '') <> 'manual')
  AND (NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running'))
    OR EXISTS (SELECT 1 FROM agent_runs c WHERE c.agent_id = agent_schedules.agent_id AND c.kind = 'scheduled-run' AND c.status IN ('succeeded', 'failed', 'cancelled')
      AND coalesce(json_extract(c.payload, '$.trigger'), '') <> 'manual'))
  AND NOT EXISTS (SELECT 1 FROM agent_runs l WHERE l.id = agent_schedules.last_run_id AND l.status = 'failed'
    AND coalesce(json_extract(agent_schedules.meta, '$.settledRunId'), '') <> l.id);

-- 3. A que ainda espera (ficou em Rotinas e nao terminou): Reservadas.
UPDATE agent_threads SET situation = 'reserved'
WHERE situation = 'routines' AND routine_agent_id IN (
  SELECT agent_id FROM agent_schedules WHERE json_extract(schedule, '$.mode') = 'once'
);
