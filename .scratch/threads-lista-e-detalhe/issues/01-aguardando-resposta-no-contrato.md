# 01: Aguardando resposta no contrato e no glossário

**What to build:** `AgentRunStatus` ganha `awaiting_user` (decisão D1): a execução do agente parou numa pergunta para a
pessoa. A thread mostra o status da última execução (ADR 0045 §1), então fica Aguardando resposta também. O web mostra
**Aguardando resposta** (curto, na linha e na faixa Em andamento) e **Aguardando resposta do usuário** (longo, nas
Informações e no aviso), com o ícone de três pontos do template e o tom âmbar.

**Blocked by:** None (can start immediately)

**Status:** todo

**Leia antes:** o [README](../README.md) (item 5, D1 e D5); `packages/contracts/src/agent-runs/agent-run-status.ts`
(`AGENT_RUN_STATUSES`, `isFinishedAgentRun`, `isOpenAgentRun`), `agent-run.dto.ts`, `thread.dto.ts`;
`apps/web/src/lib/agent-runs/run-list.ts` (`agentRunStatusName`), `components/agent-runs/RunStatusIcon.tsx`,
`lib/threads/thread-groups.ts` (`isThreadRunning`); no template, `agentStatusSvg` e `STATUS_NAMES` em `braid-threads.js`;
`apps/api/src/api-core/requests/compat/status-map.ts` (a tradução para as rotas antigas).

- [ ] ADR 0046 (emenda a 0045): Aguardando resposta é status (não fase, não situação), quem o põe e quem o tira (D5), e a
      compatibilidade com os clientes publicados.
- [ ] `CONTEXT.md`: termo **Aguardando resposta** (`awaiting_user`), com _Avoid_ "Esperando" (o `waiting` das tarefas de
      agente) e "Aguardando revisão" (situação).
- [ ] `AGENT_RUN_STATUSES` com `awaiting_user`. Decidir e testar: não é terminado (`isFinishedAgentRun` falso) nem aberto
      para o cancelamento e o lifecycle sweeper (o sweeper não pode dá-la por travada).
- [ ] Predicado **thread ativa** (`isThreadActive`: na fila, rodando ou aguardando resposta) em `thread-groups.ts`; a faixa
      Em andamento (04) o usa. A releitura de 3 s fica só para quem roda (aguardar resposta não muda sozinho), registrado no
      teste.
- [ ] Rotas antigas: o `RequestDto` e o `status-map` traduzem `awaiting_user` para um valor que os clientes antigos
      conhecem (recomendado: o de concluído), para que o Android e o desktop publicados não recusem a resposta.
- [ ] Web: `agentRunStatusName` e `RunStatusIcon` com o nome e o ícone novos, numa função pura que o Android copia.
- [ ] `pnpm --filter @repo/mobile run test` verde (mudança em `packages/contracts`), e o contrato do Android (08) sai junto.
- [ ] `pnpm run test:unit` e `pnpm run typecheck` verdes.
