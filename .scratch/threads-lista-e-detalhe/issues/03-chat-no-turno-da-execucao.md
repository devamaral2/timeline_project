# 03: Abrir o chat no turno de uma execução

**What to build:** "Na conversa" e "Responder" (detalhe da thread) e o balão da linha (lista) abrem o painel do chat com a
conversa carregada e rolam até o turno da execução, com um destaque breve (como `#exec-<runId>` em
`conversa-thread.html`). Sem execução pedida, abre no fim (o comportamento de hoje). "Responder" põe o foco no campo.

**Blocked by:** None (can start immediately); se a ligação execução ↔ turno precisar de campo novo no contrato, roda os testes de contrato do mobile

**Status:** todo

**Leia antes:** o [README](../README.md) (itens 4 e 9); `apps/web/src/components/hub/hub-open.ts` (`HubOpenDetail` só
tem `conversation.id`); `components/hub/agent-chat-panel.tsx`; o commit `7ef08f8cd`.

- [ ] O turno do chat é identificado pelo `clientMessageId` (`RequestTurnDto.id`), não pelo id da execução. Ligar os dois:
      se a execução do turno já guarda o `clientMessageId`, o detalhe da thread o expõe (`ThreadDetailDto.runs[].turnId`);
      senão, `RequestTurnDto` ganha `runId`. Qualquer dos dois é mudança em `packages/contracts`:
      `pnpm --filter @repo/mobile run test` antes do merge.
- [ ] `HubOpenConversation` ganha `turnId?` (ou `runId?`) e `focusComposer?`.
- [ ] Cada turno do chat tem a âncora da execução que o produziu; o painel rola até ela e a destaca uma vez.
- [ ] Execução que não está nas mensagens carregadas: o painel carrega para trás até achá-la ou abre no fim, sem erro.
- [ ] Teste de tela: abrir com `runId` mostra o turno certo à vista; sem `runId`, abre no fim.
- [ ] Linha em `docs/mobile-parity.md` (o Android vem no 08).
