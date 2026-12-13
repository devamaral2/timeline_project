# 07: Situação no detalhe da execução

**What to build:** Em `/execucoes/{runId}`, a pílula com menu (`SituationPicker`) dá lugar ao mesmo seletor do status da
tarefa (`TaskChoice`), com as opções **Para revisar**, **Reservadas** e **Revisadas** (decisão D4). A gravação segue por
`PUT /api/agent-runs/:id/situation`, que já escreve na thread da execução (Para revisar → Aguardando revisão, Reservadas →
Reservados, Revisadas → sem situação; a rotina volta a Rotinas). A execução continua sem o link "Abrir a conversa"
(commit `7ef08f8cd`): o caminho é "Ver a thread".

**Blocked by:** 01 (a execução aberta, inclusive `awaiting_user`, ainda recusa a decisão por esta rota: confirmar a regra)

**Status:** todo

**Leia antes:** o [README](../README.md) (item 3 e D4); `components/agent-runs/AgentRunDetailScreen.tsx`,
`SituationPicker.tsx`; `lib/agent-runs/run-situation.ts` e `lib/agent-runs/history.ts` (`DRAWER_TITLES`);
`components/task-detail/TaskChoice.tsx`.

- [ ] O seletor mostra a situação lida da thread, traduzida para Para revisar, Reservadas ou Revisadas, com o glifo de
      cada uma (`TaskSituationGlyph`).
- [ ] Os rótulos ficam Para revisar, Reservadas e Revisadas (hoje o menu diz Para revisão, Para depois, Revisadas).
- [ ] Thread Finalizada aparece como Revisadas (a rota antiga não tem Finalizar); escolher Revisadas numa thread Finalizada
      não grava nada.
- [ ] `SituationPicker` sai se nada mais o usar (a lista de threads, 04, usa o seletor de situação da thread).
- [ ] Teste de tela: trocar no detalhe da execução muda a situação da thread.
- [ ] `docs/mobile-parity.md` atualizado.
