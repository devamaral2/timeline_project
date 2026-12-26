---
status: accepted
date: 2026-12-11
---

# O worker é um segundo processo do mesmo container, sob um supervisor com fail-fast

> Nota ([ADR 0058](./0058-api-e-worker-em-dois-containers.md)): os itens 3 e 5 (o mesmo container, sob o supervisor com fail-fast) foram substituídos: a API e o worker são dois containers do mesmo pod (depois, dois pods: [ADR 0071](./0071-api-e-worker-em-dois-pods.md)), o supervisor saiu do repositório e as migrations do item 4 rodam num `initContainer`.

> Nota ([ADR 0039](./0039-dois-bancos-e-dois-processos.md)): as varreduras do chat local e das tarefas agendadas, que ficaram na API, e a de deploy, agora vivem no worker (`agents/reported-runs`, `agents/scheduled-tasks`); o contexto `domain` do worker é um esqueleto. O cancelamento do item 6 chega pela consulta própria de `WORKER_AGENTS_CANCEL_POLL_MS` (2 s), não pelo batimento do lease.

## Contexto

A remodelação da arquitetura (spec #346) separa o domínio (`packages/domain`, `app.db`) dos agentes
(`packages/agents`, `agents.db`) e quer trabalho de fundo fora do processo HTTP. Os dois arquivos SQLite moram no mesmo
volume do pod (ADR 0024), com um pod só (`Recreate`, `ReadWriteOnce`).

## Decisão

1. `apps/worker` é um app irmão de `apps/api`: nenhum importa o outro (`test/arquitetura`). O que os dois usam mora em
   pacotes: `@repo/runtime` (logger, `.env` da raiz, relógio das varreduras), `@repo/domain` e `@repo/agents`.
2. O worker tem dois contextos, `agents` (fluxos de IA, sobre `agents.db`) e `domain` (jobs determinísticos, sobre
   `app.db`), uma pasta por feature. Os contextos não se importam; só o `main.ts` os junta.
3. Os dois processos rodam no mesmo container e na mesma imagem (`apps/api/Dockerfile`), sob `scripts/supervisor`,
   dentro do carregador do 1Password. Uma imagem só porque o volume é de um pod só, e uma segunda imagem não teria onde
   rodar sem um segundo pod no mesmo volume.
4. As migrations de `app.db` e de `agents.db` rodam uma vez, em sequência, no entrypoint, antes dos processos. A API e
   o worker só abrem arquivos já migrados e recusam o que está pendente: nenhuma corrida de migration na subida.
5. Fail-fast: se um dos dois sai sem ser pedido, o supervisor para o outro e sai com erro, e o pod reinicia inteiro (a
   sonda TCP da API não vê um worker caído). `SIGTERM` e `SIGINT` vão para os dois; quem não sai no prazo leva `SIGKILL`.
6. Cancelar uma execução entre processos chega ao job pelo batimento do lease, um terço dele (20 s no padrão).

## O que ficou na API, e por quê

Só a varredura da tarefa de deploy (ADR 0031) mudou de processo, com o store dela, que se moveu sem mudança para
`packages/domain`. A varredura do chat local (ADR 0032) fica na API: o fechamento do turno passa pelo store de pedidos
(`appendEntry`, `turnMarks`), que ainda mora em `apps/api`. A das tarefas agendadas (ADR 0036) fica porque inicia
trabalho de IA pela fila `jobs` da API. Os dois seguem para o worker junto com o destino que o #354 der a esses stores.
Não existe job de recorrência: as recorrências nascem na leitura (`MaterializeRecurrencesUseCase`), e movê-las seria
comportamento novo.

## Consequências

- Um worker que cai derruba o pod; é o que se quer, e o rollout falha em vez de ficar de pé com metade dos processos.
- O pod passa a ter dois processos Node: o limite de memória sobe de 768Mi para 1280Mi.
- Em desenvolvimento `pnpm dev` migra os dois bancos antes de subir (`pnpm db:migrate`).
