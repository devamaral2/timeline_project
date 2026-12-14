# Status de tarefa de pessoa: cinco status, uma gaveta por status, gestos na lista e na agenda

Canvas: https://claude.ai/artifact/3rYTpyFfzo3ti8Ph7Bd1aX, fileira "Tarefas · status, cards e gestos"
(pranchas Cards, Tarefas por status, Gestos na lista de tarefas, Gestos na agenda). Branch `feat/tarefas-status`,
empilhada sobre `feat/threads-minimalistas`.

## Status

| Nome na tela | Código | Glifo (círculo de 24, traço 1.75) |
|---|---|---|
| Em aberto | `todo` (mantido) | círculo vazio, `--muted-foreground` |
| Reservada | `reserved` (novo) | círculo com marcador (`M9.5 7.5h5v9l-2.5-2-2.5 2z`), `--warning` |
| Feito | `done` | círculo com check, `--success` |
| Cancelada | `cancel` | círculo com X, `--muted-foreground` |
| Sem status | sem `status` (a tarefa de referência de hoje) | ponto azul, `--routine` |

- Saem `toDefine`, `doing`, `inHold` e `missed` de tudo: contratos (`HumanTaskStatus`, schema zod), domínio
  (`HUMAN_STATUSES`, entidade, CHECK do SQLite, índices), API, MCP (`apps/mcp/src/tools.ts`, a const e o texto das
  ferramentas), prompts do worker (`query-prompt.ts`, `write-context.ts`), web, Android e fixtures. Os nomes "A fazer",
  "Sem data", "Em curso", "Em espera", "Não realizado" e "Só agenda" saem da tela.
- **Migration nova** (`packages/domain/migrations/0021_status_de_tarefa.sql`): decisão do usuário, toda tarefa com um
  status antigo (`todo`, `toDefine`, `doing`, `inHold`, `missed`) vira `reserved`, inclusive as `todo`, e perde as
  datas (`started_at`, `estimated_finish_at`) e os lembretes; uma ocorrência de série fica solta da série. `done`,
  `cancel` e as sem status ficam como estão. O CHECK de status muda (SQLite não altera CHECK: reconstruir a tabela como a
  `0020` fez) e os índices que citam status acompanham. O usuário aceita zerar o banco: a migration existe para a
  produção rodar sem erro, não para preservar nada.
- **Reservada nunca tem data** (regra do domínio, não do cliente): pôr uma tarefa em `reserved` (gesto, detalhe, API,
  MCP ou agente) apaga `startedAt`, `estimatedFinishAt`, `notifyOffsetsMinutes` e o prazo da tarefa longa, e solta a
  ocorrência da série (`detachOccurrence`) sem que a série a recrie no mesmo dia. Dar uma data a uma reservada pelo
  detalhe a devolve a Em aberto (`todo`).
- Tarefa longa: pode ser `todo`, `reserved`, `done` ou `cancel` (sai a regra "nunca missed").
- `endsReminders`: `done`, `cancel` e `reserved`. `isClosedStatus`: `done` e `cancel`. `countsAsDone`: `done`.
  No Android, os alarmes exatos e o lembrete de tela cheia de uma tarefa que vira reservada ou cancelada se cancelam.
- Agenda: mostra Em aberto, Feito e Sem status com horário; **cancelada sai da agenda** (a consulta da agenda exclui
  `cancel`); reservada sai sozinha, por não ter data.

## Leitura da lista

- `GET /api/tasks/tracked` segue como está (tarefas com status), com o filtro `status` aceitando só os quatro códigos.
- **Novo**: `GET /api/tasks/reference?from=<ISO>` lista as tarefas Sem status (de referência) com início em `from` ou
  depois, por início crescente, no máximo 200, no mesmo `TaskCardDto` da lista. É a gaveta Sem status; o cliente passa o
  começo do dia de hoje no fuso da timeline.

## Lista de Tarefas (web `components/task-list`, Android equivalente)

- Uma gaveta por status, empilhadas em cascata nesta ordem e com a contagem no título: **Em aberto, Reservadas, Feitas,
  Canceladas, Sem status** (revisto em 2026-12-14: a primeira versão eram abas horizontais). Em aberto e Reservadas vêm
  abertas, as demais fechadas; a gaveta vazia não aparece.
- Cada gaveta é uma lista simples, no lugar das gavetas antigas (Para agora, Contínuas, Para depois, Finalizadas):
  Em aberto por data (atrasadas primeiro, as sem data no fim); Reservadas pela última alteração, a mais recente em cima;
  Feitas e Canceladas pela última alteração; Sem status por início.
- A faceta Status sai da gaveta de filtros (as gavetas por status a substituem); as outras facetas ficam.
- Sem o botão de status na ponta esquerda da linha: o status muda pelos gestos e pelo detalhe.
- A gaveta de subtarefas embaixo da linha continua como está.

## Cards (desenho do usuário; prancha Cards)

Duas linhas; a segunda com mais respiro (6 px entre as linhas, 11 px em cima e embaixo):

- **Tarefa**: 1ª linha, título (uma linha, reticências) e, na ponta direita, o nome do tipo e o ícone dele
  ("Treino" + haltere). 2ª linha: glifo e nome do projeto · o quando · as tags (`#tag`, quebram linha se não couberem);
  na ponta direita, o glifo do status e, se houver, a prioridade (as quatro barras). O quando: relativo e depois data e
  hora ("atrasada 1 dia 13/12, 18:00" com "atrasada 1 dia" em `--destructive`; "hoje 18:30"; "em 1 dia 15/12, 09:00";
  "em 12 dias 26/12, 10:00"); sem data, nada.
- **Thread** (Execuções): 1ª linha, título e, na ponta, o nome e o ícone do status da última execução (como já é).
  2ª linha: glifo e nome do projeto · "hoje, 15:01" / "ontem, 07:20" / data. Só o espaçamento muda (6 px entre as
  linhas, como a agenda).
- **Agenda**: o mesmo card da tarefa com uma coluna à esquerda (início em negrito, fim embaixo, mono 12) e um fio
  vertical; na 2ª linha, a duração no lugar do quando. O projeto sai da ponta direita e vai para a 2ª linha, à esquerda.
  O glifo de status deixa de ser botão.

## Gestos (lista de Tarefas e agenda; pranchas de gestos)

Reusar a linha que desliza das threads (web `components/threads/SwipeRow.tsx`, Android `ThreadSwipeRow.kt`) e os
tokens `swipeRelease`, `swipePop`, `swipeFly`, `swipeCollapse`, generalizando o componente; acrescentar o estado
"segurar e escolher".

- **Em aberto e Sem status**: para a esquerda = Reservar (marcador, `--warning`): a tarefa perde a data e vai para
  Reservadas. Para a direita e soltar = Feito (check, `--success`). Para a direita e **parar** com o dedo além do limite
  por 400 ms = a linha abre até ~184 px e mostra duas escolhas, "Feito" e "Cancelar" (X, `--destructive`), sem borda;
  o toque escolhe, tocar fora ou deslizar de volta fecha sem mudar nada.
- **Reservadas**: para a esquerda devolve a Em aberto (sem data); para a direita, Feito ou (segurando) Cancelar.
- **Feitas e Canceladas**: para a direita devolve a Em aberto; para a esquerda, nada.
- Na lista, a linha que muda de status sai voando e fecha, e a contagem das gavetas acompanha.
- **Agenda**: os mesmos gestos das tarefas Em aberto. Feito: a linha volta ao lugar e o glifo vira Feito (a tarefa
  continua no dia). Reservar e Cancelar: a linha sai voando e fecha (some da agenda).
- Sessão somente leitura: não desliza. Acessibilidade: as mesmas saídas que o `SwipeRow` das threads já dá ao leitor
  de tela, com as ações Reservar, Feito e Cancelar.
- A troca chama a rota de status que já existe (a da escolha de status do detalhe), com o código novo.

## Detalhe da tarefa

A escolha de status mostra os cinco (Em aberto, Reservada, Feito, Cancelada, Sem status). Reservada apaga a data como
qualquer outro caminho (o servidor garante).

## Documentos

- `CONTEXT.md`: o termo do status de tarefa de pessoa com os cinco; "Sem status" = tarefa de referência.
- ADR nova `docs/adr/0047-cinco-status-de-tarefa-de-pessoa.md` (o que saiu, Reservada sem data, a migration que
  reserva tudo).
- `docs/mobile-parity.md`: uma linha "Status de tarefa, gavetas e gestos".

## Fora do escopo

Os status das execuções e as situações das threads não mudam. O banco de produção não é zerado por esta branch.
