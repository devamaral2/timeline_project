---
status: accepted
date: 2026-12-14
---

# Cinco status de tarefa de pessoa, e a Reservada nunca tem data

Substitui os sete status de tarefa de pessoa do [TDD do banco novo](../tdd/novo-banco-de-dados.md) (`todo`, `toDefine`, `doing`,
`inHold`, `done`, `cancel`, `missed`) e a regra "a tarefa longa nunca é `missed`". Os status das **Execuções de agente** e as
situações das **Threads** ([ADR 0045](./0045-execucoes-como-threads-com-projeto-obrigatorio.md),
[ADR 0046](./0046-status-aguardando-resposta-na-execucao.md)) não mudam. Spec em `.scratch/tarefas-status/README.md`.

## Contexto

A lista de Tarefas agrupava por sete status e por gavetas (Para agora, Contínuas, Para depois, Finalizadas) que misturavam
duas perguntas: "em que pé está" e "quando". Três dos sete nunca tiveram uso próprio: `toDefine` ("Sem data") era só uma
`todo` sem data, `doing` ("Em curso") e `inHold` ("Em espera") dependiam de a pessoa lembrar de mudá-los, e `missed` ("Não
realizado") era uma marca manual de uma coisa que a tela já calcula ("atrasada"). O dono pediu uma lista com uma gaveta por
status e gestos de deslizar para mudar de status, no lugar do botão de status na ponta da linha.

## Decisão

1. **Os status de uma tarefa de pessoa são quatro, mais a ausência de status.** `todo` (Em aberto), `reserved` (Reservada),
   `done` (Feito) e `cancel` (Cancelada); sem `status` a tarefa é a **Tarefa de referência** ("Sem status", o ponto azul).
   Saem `toDefine`, `doing`, `inHold` e `missed`, de tudo: contratos (`HumanTaskStatus`, o schema zod), domínio
   (`HUMAN_STATUSES`, a entidade, o CHECK do SQLite), API, MCP, prompts do worker, web e Android.
2. **A Reservada nunca tem data, e quem garante é o domínio.** Pôr uma tarefa em `reserved` (na criação ou na edição, por
   qualquer caminho: gesto, detalhe, API, MCP, agente ou o molde de uma série) apaga `startedAt`, `estimatedFinishAt`,
   `notifyOffsetsMinutes` e, na tarefa longa, o prazo, e solta a ocorrência da série (`detachOccurrence`). Pedir `reserved`
   e uma data na mesma edição vale `reserved`: a data se perde. Dar uma data a uma reservada, sem pedir outro status, a
   devolve a `todo`. A entidade ainda recusa (`A reserved task never has a date`) uma tarefa reservada com data que chegue
   por outro caminho, como uma linha gravada. A ocorrência solta conserva `recurrence_id` e `occurrence_on`: o índice único
   por dia e a marca d'água da materialização impedem a série de recriá-la, e editar a série não passa por cima dela.
3. **A tarefa longa** pode ser `todo`, `reserved`, `done` ou `cancel`. Sai a regra "nunca `missed`"; continua sem série e
   sempre com status. Reservada, perde o prazo como qualquer reservada.
4. **Quem encerra o quê.** `done` e `cancel` encerram a tarefa (`isClosedStatus`); só `done` conta como feita
   (`countsAsDone`); `done`, `cancel` e `reserved` encerram os lembretes (`endsReminders`), então o cliente cancela os
   alarmes de uma tarefa que vira reservada ou cancelada.
5. **A agenda** lista Em aberto, Feito e Sem status com horário. **A Cancelada sai da agenda** (a consulta a exclui); a
   Reservada sai sozinha, por não ter data.
6. **Migration `0021_status_de_tarefa.sql`.** Decisão do dono: toda tarefa com um status antigo (`todo`, `toDefine`, `doing`,
   `inHold`, `missed`), as `todo` inclusive, vira `reserved`, sem as datas e sem os lembretes, e a ocorrência de série
   fica solta (`recurrence_detached = 1`, ainda ocupando o dia). `done`, `cancel` e as sem status ficam como estão. O molde
   de uma série (`recurrences.template`) com um status que saiu vira `todo`, não `reserved`, para a série seguir gerando
   tarefas com data como gerava. Um molde que a pessoa põe em `reserved` depois continua valendo (item 2): cada dia gera
   uma ocorrência reservada, sem data e solta da série.
   `tasks` é reconstruída (o SQLite não altera CHECK) com `tasks_status_valid` aceitando só NULL, `todo`, `reserved`, `done` e
   `cancel`, e `tasks_long_running_shape` sem o `status <> 'missed'`; os seis índices voltam, o `tasks_tracked_idx` inclusive.
   O dono aceita zerar o banco: a migration existe para a produção rodar sem erro, não para preservar o que o `todo` quis
   dizer. O banco de produção não é zerado por esta decisão.
7. **Leitura.** `GET /api/tasks/tracked` segue como está, com o filtro `status` aceitando só os quatro códigos. A rota
   `GET /api/tasks/reference?from=<ISO>`, criada na primeira versão para a gaveta Sem status, **saiu** com a revisão
   "Deslizar com paradas" abaixo: a tarefa de referência só aparece na agenda, que já a lê.
8. **Os agentes.** No prompt de consulta, "em aberto" é `status = 'todo'`, "reservadas" é `status = 'reserved'`, "não
   finalizadas" ou "pendentes" é `status IN ('todo','reserved')` e "finalizadas" é `status IN ('done','cancel')`; a tarefa sem
   status não entra em nenhuma. O contexto de escrita traz as tarefas `todo` e `reserved`. As ferramentas do MCP e os
   prompts de escrita e de edição citam só os quatro códigos e dizem que a reservada não tem data.

## Consequências

- Nenhum cliente precisa saber a regra da Reservada para ficar certo: a resposta da API já vem sem as datas. O cliente só a
  repete para mostrar o resultado antes da resposta (atualização otimista).
- A Leitura diária é achada pelo dia do `startedAt` e pelo nome: uma reservada perde o dia e deixa de ser achada, então guardar uma
  página no mesmo dia cria outra Leitura diária em vez de reabrir a reservada. Efeito aceito.
- O contrato mudou de forma que quebra clientes antigos: um app Android sem atualização recebe `reserved` num campo que o
  `enum` dele não conhece. A paridade web e mobile (`docs/mobile-parity.md`) cobre isso no mesmo conjunto de mudanças.
- Rollback da migration só pelo backup que o deploy faz antes de aplicar (a cópia `antes-de-0021...` do runner sai quando a
  migration dá certo, [ADR 0025](./0025-auth-em-sqlite.md), emenda de 2026-12-23): o que virou `reserved` não tem como voltar a
  `doing` ou `inHold`.

## Alternativas descartadas

- **Manter `todo` como estava e criar `reserved` só para o que o dono marcasse.** Deixaria meses de tarefas antigas em Em
  aberto sem data, que é a bagunça que a mudança quer limpar.
- **A Reservada guardar a data e só escondê-la.** Dois estados para a mesma tarefa (reservada com data, reservada sem), e o
  gesto "devolve a Em aberto (sem data)" não teria o que dizer. A regra "sem data" é mais simples de explicar e de testar.
- **Fazer a regra no cliente.** Web, Android, MCP e agente teriam de repeti-la; um deles esqueceria.

## Revisão (2026-12-14)

A primeira versão abria a lista em abas horizontais, uma por status. O dono preferiu a lista em cascata, como antes: as
cinco gavetas (Em aberto, Reservadas, Feitas, Canceladas, Sem status) empilhadas, com a contagem no título; Em aberto e
Reservadas vêm abertas, as demais fechadas, e a gaveta vazia não aparece. O status, a ordem de cada gaveta e os gestos
não mudam.

## Revisão (2026-12-14): deslizar com paradas, abas e glifos novos

Decisão do dono sobre a opção C ("Paradas") do canvas de gestos; spec em `.scratch/swipe-paradas/README.md`. O domínio, o
contrato e a migration 0021 não mudam. Muda a tela, no web e no Android:

1. **Abas no lugar das gavetas empilhadas.** A lista de Tarefas tem quatro abas, nesta ordem: Em aberto, Reservadas,
   Feitas, Canceladas. Só uma fica aberta (entra em Em aberto), a aba aberta escreve o nome e as outras mostram o glifo e a
   contagem; a aba vazia continua na faixa, com zero. É a faixa de abas do sistema (linha fina embaixo da aberta), não uma
   pílula. A revisão anterior, que voltava às gavetas, fica substituída.
2. **A Sem status sai da lista de Tarefas.** Ela é uma marca de horário e só aparece na agenda; uma Sem status sem horário
   não existe (a entidade exige `startedAt`). Com isso `GET /api/tasks/reference` foi apagada: rota, caso de uso, operação
   do OpenAPI, a consulta `reference` do `TaskCardQuery` e os clientes do web e do Android.
3. **O gesto tem paradas.** A linha anda até 84 px (primeira parada) e 176 px (segunda), com ímã de 16 px; soltar numa parada
   escolhe a ação dela, soltar antes devolve a linha. À direita de uma tarefa Em aberto ou Reservada: Feito, depois
   Cancelar. **A segunda parada substitui o "segurar para escolher"**, que saiu com os botões que ele abria. À esquerda:
   Reservar (ou, na Reservada, voltar a Em aberto). Feita e Cancelada só voltam a Em aberto, para a direita. O lado sem ação
   cede no máximo 28 px.
4. **A confirmação tem quatro tempos**, e a tela segue a animação, não a rede: o glifo da parada pula; a linha fecha de volta
   já com o glifo novo, e as abas contam (a de destino toma a cor da ação); a linha descansa; a altura fecha e a linha sai
   da aba. A gravação parte ao soltar. Na agenda, Feito e Em aberto param no segundo tempo (a linha fica no dia). Se o
   servidor recusa, a linha volta ao que era e a tela avisa. Com movimento reduzido tudo acontece de uma vez.
5. **Glifos.** Em aberto é o círculo com um ponto no centro; Reservada, o marcador; Feito, o visto e Cancelada, o X, os dois
   sem círculo; Sem status segue o ponto azul. O título de uma tarefa feita não é riscado.
6. **A agenda não muda**, a não ser pelo gesto e pelos glifos.

Os tempos são os tokens `swipeSnap`, `swipePop`, `swipeConfirm`, `swipeRelease`, `swipeRest` e `swipeCollapse` de
`packages/theme/src/motion.ts` (`swipeFly` saiu: a linha não voa mais).
