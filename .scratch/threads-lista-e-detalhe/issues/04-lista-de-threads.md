# 04: Lista de threads

**What to build:** A tela `/{userId}/execucoes` fica como `lista-threads.html`:

- Sem o cabeçalho grande: a barra de navegação tem Agenda (voltar), o título Execuções, Tarefas agendadas (relógio) e Nova
  conversa (+). O resumo "n aguardando revisão · n reservadas" sai.
- A faixa **Em andamento** no topo, igual à do chat (`OtherConversations`): título com contagem e uma linha por thread que
  anda (Na fila, Trabalhando, Aguardando resposta), com o ícone do tipo, o título e o status. Tocar na linha abre o
  detalhe; o ↗ abre a conversa no turno atual.
- Cada linha: à esquerda o **glifo da situação**, que abre a escolha (Aguardar revisão, Reservar, Finalizar, Sem marcação);
  no meio o título (leva ao detalhe), o quando, o status, o projeto e uma linha de nota com a contagem de execuções; à
  direita o **balão da conversa** (vira "Responder", em âmbar, quando aguarda resposta).
- Busca e filtro de projeto na gaveta de filtros das outras abas (D3): fichas de projeto e o modo de busca acima do teclado.

**Blocked by:** 01 (status novo), 03 (link da conversa), 06 (link das threads sem chat)

**Status:** todo

**Leia antes:** o [README](../README.md) (itens 1, 2, 6, 9 e D3); `components/threads/ThreadsScreen.tsx`, `ThreadRow.tsx`;
`components/hub/other-conversations.tsx`; `components/agent-runs/SituationPicker.tsx` (o menu, hoje tipado em
`TaskSituation`); `lib/threads/thread-groups.ts`.

- [ ] `ThreadSituationPicker`: o menu do `SituationPicker` com as situações da thread e "Sem marcação" ("Padrão
      (Rotinas)" na rotina), gravando por `PUT /api/threads/:id/situation`, otimista com volta no erro.
- [ ] A faixa Em andamento reaproveita o visual de `OtherConversations` (componente comum ou o mesmo CSS), com o status de
      execução (`AgentRunStatus` + fase) no lugar do `AgentStatus`, e aceita threads de qualquer tipo.
- [ ] Linha com dois destinos que não se sobrepõem: título → detalhe; balão → conversa (03 no chat, 06 nos outros).
- [ ] A gaveta de filtros (a mesma de Tarefas, Agenda e Artefatos) com busca por título e fichas de projeto; "Limpar" volta a lista inteira.
- [ ] Testes de tela: trocar a situação pelo glifo move a linha de grupo; Em andamento só aparece com thread andando; o
      balão leva à conversa.
- [ ] Linha "Threads" de `docs/mobile-parity.md` atualizada.
