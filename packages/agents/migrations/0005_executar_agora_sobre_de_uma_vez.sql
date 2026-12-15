-- Complemento da 0004 (ela ja rodou e nao se edita). A 0004 so marcou (`meta.threadPromoted`) a tarefa de uma vez que
-- terminou sem nenhuma execucao aberta; a que terminou o disparo original e tinha um "Executar agora" aberto na hora
-- (`payload.trigger = 'manual'`, que toma o lugar de `last_run_id`) ficou sem a marca, e quando esse "Executar agora"
-- fechasse a promocao a Aguardando revisao se repetiria sobre a thread que a pessoa tinha reservado.
-- Aqui so se acrescenta a marca: a situacao da thread fica como a 0004 a deixou. O disparo original ainda aberto (agenda ou
-- nova tentativa) segue sem marca. So conta como acabado o disparo que a regra `FINISHED` de `schedule-state.ts` daria por
-- acabado: o que deu certo ou foi cancelado, ou o que falhou e o varredor ja assentou (`meta.settledRunId`). A falha sem
-- assentar tinha uma nova tentativa armada que o "Executar agora" apagou: a thread nunca foi promovida, e a marca
-- suprimiria a primeira promocao. Idempotente: so toca o agendamento que ainda nao tem a marca.
UPDATE agent_schedules SET meta = json_set(meta, '$."threadPromoted"', json('true'))
WHERE json_extract(schedule, '$.mode') = 'once' AND next_run_at IS NULL AND retry_at IS NULL AND last_run_id IS NOT NULL
  AND coalesce(json_extract(meta, '$.threadPromoted'), 0) = 0
  AND EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running'))
  AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running')
    AND coalesce(json_extract(r.payload, '$.trigger'), '') <> 'manual')
  AND EXISTS (SELECT 1 FROM agent_runs c WHERE c.agent_id = agent_schedules.agent_id AND c.kind = 'scheduled-run'
    AND coalesce(json_extract(c.payload, '$.trigger'), '') <> 'manual'
    AND (c.status IN ('succeeded', 'cancelled')
      OR (c.status = 'failed' AND coalesce(json_extract(agent_schedules.meta, '$.settledRunId'), '') = c.id)));
