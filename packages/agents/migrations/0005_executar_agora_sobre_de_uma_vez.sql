-- Complemento da 0004 (ela ja rodou e nao se edita). A 0004 so marcou (`meta.threadPromoted`) a tarefa de uma vez que
-- terminou sem nenhuma execucao aberta; a que terminou o disparo original e tinha um "Executar agora" aberto na hora
-- (`payload.trigger = 'manual'`, que toma o lugar de `last_run_id`) ficou sem a marca, e quando esse "Executar agora"
-- fechasse a promocao a Aguardando revisao se repetiria sobre a thread que a pessoa tinha reservado.
-- Aqui so se acrescenta a marca: a situacao da thread fica como a 0004 a deixou. O disparo original ainda aberto (agenda ou
-- nova tentativa) segue sem marca. So conta como acabado o disparo que a regra `FINISHED` de `schedule-state.ts` daria por
-- acabado: o que deu certo ou foi cancelado, ou o que falhou e o varredor desistiu de repetir. `meta.settledRunId` sozinho
-- nao diz isso: `settle` o grava tanto ao desistir quanto ao armar a nova tentativa, e o "Executar agora" apaga a nova
-- tentativa (`retry_at`, `attempt`) mas deixa o `settledRunId`; a thread dessa nunca foi promovida e a marca suprimiria a
-- primeira promocao. O que o dado ainda mostra e por que o varredor desistiria (`retryFor` em `sweep-scheduled-tasks.ts`):
-- a tentativa da execucao no teto (`payload.attempt` >= `SCHEDULED_RUN_MAX_ATTEMPTS`, 4), `meta.noRetry` da execucao,
-- `meta.noRetryRunId` do agendamento apontando para ela, ou um `entity.touched` no log dela (ela pode ter agido). A falha
-- assentada sem nenhum desses motivos e a que armou nova tentativa: fica sem marca. Na duvida, sem marca: a thread no
-- pior caso e promovida de novo a Aguardando revisao (mostra o resultado), enquanto a marca errada o esconderia.
-- So conta o disparo da geracao atual do agendamento. Reagendar a de uma vez (`edit` em `schedules-repository.ts`) guarda as
-- execucoes antigas e zera `threadPromoted`; um sucesso de antes do reagendamento nao pode marcar a nova geracao. O
-- agendamento nao guarda quando foi reagendado (`updated_at` anda a cada disparo, assentamento e "Executar agora"), mas cada
-- geracao dispara o horario marcado uma vez (`payload.trigger = 'schedule'`) e as novas tentativas (`'retry'`) vem depois
-- dele: a geracao atual comeca na execucao `schedule` mais recente (por `created_at`), e so conta a execucao nao manual criada
-- nela ou depois. Sem nenhuma execucao `schedule` o dado nao diz qual e a geracao, e o agendamento fica sem marca.
-- Idempotente: so toca o agendamento que ainda nao tem a marca.
UPDATE agent_schedules SET meta = json_set(meta, '$."threadPromoted"', json('true'))
WHERE json_extract(schedule, '$.mode') = 'once' AND next_run_at IS NULL AND retry_at IS NULL AND last_run_id IS NOT NULL
  AND coalesce(json_extract(meta, '$.threadPromoted'), 0) = 0
  AND EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running'))
  AND NOT EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = agent_schedules.agent_id AND r.kind = 'scheduled-run' AND r.status IN ('queued', 'running')
    AND coalesce(json_extract(r.payload, '$.trigger'), '') <> 'manual')
  AND EXISTS (SELECT 1 FROM agent_runs c WHERE c.agent_id = agent_schedules.agent_id AND c.kind = 'scheduled-run'
    AND coalesce(json_extract(c.payload, '$.trigger'), '') <> 'manual'
    AND c.created_at >= (SELECT max(g.created_at) FROM agent_runs g WHERE g.agent_id = agent_schedules.agent_id
      AND g.kind = 'scheduled-run' AND json_extract(g.payload, '$.trigger') = 'schedule')
    AND (c.status IN ('succeeded', 'cancelled')
      OR (c.status = 'failed' AND coalesce(json_extract(agent_schedules.meta, '$.settledRunId'), '') = c.id
        AND (coalesce(json_extract(c.payload, '$.attempt'), 1) >= 4
          OR coalesce(json_extract(c.meta, '$.noRetry'), 0) = 1
          OR coalesce(json_extract(agent_schedules.meta, '$.noRetryRunId'), '') = c.id
          OR EXISTS (SELECT 1 FROM agent_run_events e WHERE e.run_id = c.id AND e.type = 'entity.touched')))));
