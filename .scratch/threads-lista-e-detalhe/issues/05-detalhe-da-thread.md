# 05: Detalhe da thread

**What to build:** `/execucoes/threads/{id}` fica como `detalhe-thread.html`:

- Sem a linha acima do título (tipo · projeto · status): o título vem logo depois da navegação, que ganha o menu ⋮
  (Copiar ID da thread).
- Sob o título, a **situação** no `TaskChoice` do detalhe da tarefa ("Aguardando revisão ⌄"), com a opção Sem marcação. Os
  quatro botões de `ThreadSituationControls` saem.
- **Responder na conversa** (thread de chat) ou **Abrir conversa** (outros tipos, 06).
- Quando aguarda resposta, o aviso âmbar com a pergunta do agente e o botão Responder (abre o chat no turno, com foco).
- **Informações**: Status (com ícone), Tipo, Projeto, Conversa ("Abrir conversa completa (n execuções) ↗"), Atividade
  (quando e duração).
- **Execuções** em linha do tempo enxuta, da mais nova para a mais antiga: ícone do status, `#n`, título (leva ao detalhe
  da execução), uma linha de nota (o status longo ou o resultado), hora e duração, e o atalho "Na conversa ↗" ("Responder
  ↗" na que aguarda resposta), que leva ao turno daquela execução.

**Blocked by:** 01, 03

**Status:** todo

**Leia antes:** o [README](../README.md) (itens 3, 4, 7, 8, 9); `components/threads/ThreadDetailScreen.tsx`,
`ThreadSituationControls.tsx`; `components/task-detail/TaskChoice.tsx` e `TaskDetailHeader.tsx`;
`components/detail/detail-parts` (`DetailFacts`).

- [ ] `TaskChoice` usado sem cópia (se precisar sair de `task-detail/`, vai para um lugar comum com o mesmo nome).
- [ ] `ThreadSituationControls` removido, com os testes que o usam reescritos para o seletor.
- [ ] Informações com as cinco linhas; a rotina mostra também "Tarefa agendada ↗".
- [ ] Execuções em linhas de uma a três linhas de texto, sem cartão; cada uma com o link da conversa no turno dela.
- [ ] Testes de tela: trocar a situação pelo seletor; o aviso só aparece aguardando resposta; o link de cada execução
      leva ao turno certo.
- [ ] `docs/mobile-parity.md` atualizado.
