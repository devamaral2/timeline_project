# Spec: lista e detalhe de threads pelos templates

Templates de referência (abrir com o web no ar, `/templates/threads/index.html`): por ora em
`apps/web/public/templates/threads/` desta worktree, **sem commit** (tudo em `public/` sai junto com o web de produção; o
lugar definitivo está em aberto). `index.html` é a prancha; `lista-threads.html`, `detalhe-thread.html`,
`conversa-thread.html`. Nasceram na worktree `.worktrees/thread-html-templates` (conversa do Antigravity, 2026-12-13), já
com o retorno do dono que esta spec implementa; a cópia de lá ficou para trás (não esconde o campo de resposta nas threads
que não são chat). Base: [ADR 0045](../../docs/adr/0045-execucoes-como-threads-com-projeto-obrigatorio.md).

## Problem Statement

A tela de Execuções virou lista de threads (ADR 0045), mas, para quem usa:

- O topo da lista ocupa meia tela (resumo "1 aguardando revisão · 2 reservadas", título grande "Threads", "Nova conversa",
  busca e fichas de projeto) antes da primeira thread.
- A situação (Aguardar revisão, Reservar, Finalizar) só muda dentro da thread aberta, por quatro botões largos
  ("Decisão da thread"). Na lista não dá para ver nem trocar a situação de cada linha.
- Não há como saber, olhando a lista, que o agente parou esperando uma resposta minha: o status só diz como a última
  execução terminou ("Concluída").
- A lista não tem o "Em andamento" que o chat já tem, e não tem atalho direto para a conversa: toda linha leva só ao
  detalhe.
- No detalhe, a linha acima do título ("Sessão local · Braid · Concluída") repete o que as Informações deveriam dizer, e as
  execuções são cartões grandes que não levam ao ponto da conversa em que aconteceram.

## Solution

O retorno do dono, item por item, e onde cada um está no template:

| # | Pedido | Template | Ticket |
|---|---|---|---|
| 1 | A lista não tem o cabeçalho grande | `lista-threads.html`: só a barra de navegação (Agenda · Execuções · Tarefas agendadas · Nova conversa) | 04 |
| 2 | Ícone com a situação de cada thread, que troca entre Aguardar revisão, Reservar e Finalizar | glifo à esquerda da linha, abre a lista de escolha | 04 |
| 3 | A troca de situação usa o mesmo seletor do status da tarefa (`TaskChoice`), não os botões | `detalhe-thread.html`: "Aguardando revisão ⌄" sob o título | 05, 07 |
| 4 | Cada execução do detalhe leva à conversa inteira, no momento daquela execução | "Na conversa ↗" / "Responder ↗" em cada execução; `conversa-thread.html#exec-<runId>` | 03, 05 |
| 5 | Status "Aguardando resposta do usuário", na thread e na execução | ícone de três pontos, tom âmbar, e o aviso no detalhe | 01, 02 |
| 6 | "Em andamento" na lista igual ao do chat com IA | faixa no topo da lista | 04 |
| 7 | Execuções em linhas enxutas, não cartões grandes | linha do tempo: status, `#n`, título, uma linha de nota, hora e duração | 05 |
| 8 | O que fica acima do título vai para as Informações | Informações: Status, Tipo, Projeto, Conversa, Atividade | 05 |
| 9 | A lista leva ao detalhe e direto à conversa; o detalhe leva à conversa | linha: título → detalhe, balão → conversa; detalhe: "Responder na conversa" e a linha Conversa | 03, 04, 05 |

### Regras que valem para todas as telas

- **Situação** (da thread, ADR 0045): escolha única entre Aguardar revisão, Reservar e Finalizar, mais **Sem marcação**
  (limpa: a thread volta a Recentes; a rotina volta a Rotinas, e a opção se chama "Padrão (Rotinas)"). Escolher o valor
  que já está não grava nada (comportamento do `TaskChoice`). Os grupos da lista não mudam: Aguardando revisão (destacado),
  Rotinas, Reservados, Recentes, Finalizadas (fechado).
- **Aguardando resposta** é status, não situação: diz que o agente parou numa pergunta. A situação é a decisão da pessoa.
  As duas aparecem juntas (o template mostra "Aguardando revisão" + "Aguardando resposta" na mesma thread).
- **Conversa da thread**, por tipo (D2):
  - `chat`: abre o chat (painel do hub) com a conversa carregada e rola até o turno da execução pedida.
  - `routine`, `local`, `run`, `deploy`: abre a leitura da thread, cada execução em sequência (a "Conversa" de cada
    execução, a mesma de `RunConversation`), sem campo de resposta.
- **Paridade**: toda mudança visível do web tem a mesma no Android (`apps/mobile`) e uma linha em
  `docs/mobile-parity.md`. Mudança em `packages/contracts` roda `pnpm --filter @repo/mobile run test` antes do merge.
- Este trabalho desfaz em parte o commit `7ef08f8cd` ("a execução não leva a conversa; o caminho é a thread"): o caminho
  continua passando pela thread (é no detalhe da thread que cada execução ganha o link), e o detalhe da execução segue sem
  "Abrir a conversa".

## Decisões do dono (2026-12-13)

- **D1. Aguardando resposta é status da execução**: `awaiting_user`, o oitavo valor de `AgentRunStatus` ao lado de
  `queued`, `running`, `succeeded`, `failed` e `cancelled`. É o estado em que a execução do agente deixou a thread; o
  status da thread é o da última execução (ADR 0045 §1), então a thread também fica `awaiting_user`. Não é fase: a fase
  segue sendo o detalhe fino dentro de um status (`awaiting_transcription`), e o que organiza "merece ou não a nossa
  atenção" é a **situação** (Aguardando revisão, Reservados…), que é da pessoa. Consequência: o `z.enum` do Android e do
  desktop publicados não conhece o valor; o ticket 01 trata a compatibilidade.
- **D2. A conversa das threads que não são chat** é uma tela de leitura,
  `/{userId}/execucoes/threads/{id}/conversa`, com a Conversa de cada execução em sequência e sem campo de resposta.
- **D3. Busca e filtro de projeto** vão para a gaveta de filtros que Tarefas, Agenda e Artefatos já usam (fichas de
  projeto e o modo de busca acima do teclado).
- **D4. O detalhe da execução fica com Para revisar, Reservadas e Revisadas**, no mesmo seletor do status da tarefa
  (`TaskChoice`) no lugar da pílula com menu. A gravação segue pela rota da execução
  (`PUT /api/agent-runs/:id/situation`), que já escreve na thread: Para revisar → Aguardando revisão, Reservadas →
  Reservados, Revisadas → sem situação (Recentes; a rotina volta a Rotinas).
- **D5. Quem põe e quem tira Aguardando resposta**: o agente, por uma ferramenta do worker (`ask_user`), que encerra o turno
  com a pergunta; a próxima mensagem da pessoa abre a execução seguinte, e a thread passa a mostrar o status dela. Só a
  thread de chat chega a esse status (as outras não têm campo de resposta).

## Fora do escopo

- O visual dos templates fora deste retorno (temas Hermes e Preto, a prancha `index.html`).
- O desktop `candeia`.
- Novos grupos de situação ou regra de entrada automática em Aguardando revisão (segue "nada entra sozinho").

## Tickets

Em `issues/`, na ordem:

1. [01 Aguardando resposta no contrato e no glossário](issues/01-aguardando-resposta-no-contrato.md)
2. [02 O agente marca e a mensagem nova limpa](issues/02-agente-marca-aguardando-resposta.md)
3. [03 Abrir o chat no turno de uma execução](issues/03-chat-no-turno-da-execucao.md)
4. [04 Lista de threads](issues/04-lista-de-threads.md)
5. [05 Detalhe da thread](issues/05-detalhe-da-thread.md)
6. [06 Conversa das threads que não são chat](issues/06-conversa-das-threads-sem-chat.md)
7. [07 Situação no detalhe da execução](issues/07-situacao-no-detalhe-da-execucao.md)
8. [08 Android: lista, detalhe e conversa](issues/08-android-paridade.md)

Dependências: 01 → 02; 01 → 04, 05, 07 (o status novo); 03 → 04, 05 (o link da conversa); 06 → 04, 05 (o link das
threads sem chat); 08 acompanha cada ticket de web (mesmo PR ou PR vinculado). O 01 e a parte de contrato do 08 saem
juntos: o Android publicado precisa conhecer `awaiting_user` antes de a API mandar o valor.
