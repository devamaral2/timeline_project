---
status: accepted
date: 2026-12-12
---

# As execuções são threads, e toda ação de IA tem projeto

Emenda a [ADR 0042](./0042-conversa-turnos-e-escolha-de-revisao-no-agents-db.md), item 5 (a escolha de revisão), e a
[ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md) (onde cada execução mora e o que a tela de Execuções lista).
Segue a [ADR 0039](./0039-dois-bancos-e-dois-processos.md): tudo vive no `agents.db`, e a API só importa `@repo/agents/store`.

## Contexto

A tela de Execuções contava execuções: cada turno de chat, cada disparo de rotina e cada voz ou edição era uma linha, e a
decisão da pessoa sobre o resultado (Para revisar, Guardada, Revisada) morava em dois lugares: no `meta` da conversa (para
um chat) e no `meta` da execução (para uma execução solta). Uma conversa de dez turnos enchia a lista, a rotina não tinha
casa, e "o que ainda falta eu olhar" não era uma pergunta com uma resposta só. Além disso, uma execução podia nascer sem
projeto, e o resto do produto (tarefas, artefatos, conversas) sempre tem um.

O dono pediu: Execuções sai da barra inferior e vira um link no lugar do check do topo do chat; toda ação de IA tem projeto;
a execução é uma **thread** com as suas execuções, e é a thread que tem o controle de revisar, deixar para depois, o
programado e o finalizado; cada execução tem o seu status e a thread mostra o da última.

## Decisão

1. **A thread é uma linha de `agent_threads`** (`agents.db`, migration 0002): `id`, `user_id`, `kind` (`chat`, `local`,
   `run`, `routine`), `title`, `project_id`, `situation`, `routine_agent_id` e as datas. Toda execução tem `thread_id`
   (`agent_runs.thread_id`): a coluna nasce nula, a migration preenche o que existe, e dois gatilhos recusam uma
   execução sem thread dali em diante. O status e a fase que a thread mostra são os da última execução, lidos, nunca
   copiados; `updatedAt` da thread é a atividade mais recente, da thread ou de qualquer execução dela.
2. **Quem é a thread de cada execução** (decidido no `insertRun`, nesta ordem, então não há thread órfã e a idempotência do
   `dedupe_key` segue valendo): o `threadId` pedido; a conversa (o id da thread é o da conversa, então o `requestId` e o
   `sessionId` dos clientes não mudam); a thread da execução que a causou (`originRunId`, do mesmo usuário: o cálculo do
   alimento que um turno de chat criou entra na thread do chat); a thread da rotina (uma por tarefa agendada, o id é o do
   agente, um disparo é uma execução dela); senão uma thread nova, que tem o id da primeira execução (o pedido solto abre a sua).
3. **A situação é da thread, sempre tem uma, e são quatro** (emenda de 2026-12-13, decisão do dono, spec das threads
   minimalistas; valia antes: `null` era a thread comum, em Recentes): `awaiting_review` (Aguardando revisão, o grupo
   destacado no topo da lista, **onde toda thread nasce**), `reserved` (Reservadas, deixar para depois), `routines` (Rotinas,
   só o servidor a põe, a pessoa não a escolhe) e `finished` (Finalizadas). Não existe thread sem situação: `null` e o filtro
   `none` saíram do contrato (a linha antiga com situação nula é lida como `awaiting_review`, sem migration de dados). A
   pessoa muda em `PUT /api/threads/:id/situation` com uma das três que escolhe (`awaiting_review`, `reserved`, `finished`; o
   último vence; `null` e `routines` são 400), e uma mensagem nova numa conversa devolve Reservadas e Finalizadas a Aguardando
   revisão (a conversa voltou a andar). A situação não depende do status: uma thread pode esperar revisão com a última
   execução ainda rodando.
   **A tarefa agendada em pé tem a situação fixa e não a troca** (`409` no `PUT` e nas rotas antigas): a recorrente vive em
   Rotinas, e a de uma vez (`mode: "once"`) em Reservadas até disparar e terminar, quando vira uma thread comum em Aguardando
   revisão (`promoteFinishedOnce`, a mesma regra de "terminada" do `FINISHED`). A rotina só se **cancela**
   (`DELETE /api/requests/scheduled/:id`): para de disparar, a thread vai para Finalizadas e as execuções ficam. O DTO diz o
   que a thread é: `ThreadDto.schedule` (`{ mode, nextRunAt }`) é `null` na thread comum, `mode: "repeat" | "cron"` na rotina
   e `mode: "once"` na agendada que ainda não disparou ("Agendada"); o detalhe traz `rule`, `description` e `agentName`
   (Agenda, Próximo disparo, Agente).
4. **Toda ação de IA tem projeto.** A execução e a thread nascem com o `projectId` que o pedido nomeou ou, sem ele, o
   **projeto padrão da pessoa**, criado na primeira necessidade: o **`Geral`**, um projeto comum (não o pessoal `diario`)
   que a pessoa pode renomear e apagar (apagado, nasce de novo na próxima necessidade; um projeto dela que já se chame
   "geral" serve, porque o nome é único) (`ensureGeneralProject`). O store recebe `defaultProject(userId)` por injeção (API e
   worker passam o do `app.db`), então o `agents.db` continua sem enxergar o `app.db`. A linha antiga sem projeto recebe o
   padrão na primeira leitura (a coluna da migration aceita nulo só porque ela não vê o `app.db`).
5. **A API tem as rotas da thread** (`GET /api/threads?situation&projectId&limit&cursor`, `GET /api/threads/:id` com as
   execuções, as 200 mais recentes, e o `PUT` da situação), e **as rotas antigas ficaram, apontadas para a thread**:
   `PUT /api/agent-runs/:id/situation` (corpo `to_review|bookmarked|reviewed`) e `PUT /api/requests/:id/skip-review` gravam na
   thread da execução e da conversa (Para revisar → Aguardando revisão, Guardada → Reservadas, Revisada → Finalizadas; antes
   Revisada limpava a situação, que não existe mais). A leitura traduz de volta: o `RequestDto` (`skipReview`, `bookmarked`,
   `situation`) e o `meta.situation` da execução terminada vêm da situação da thread (Aguardando revisão → `to_review`,
   Reservadas → `bookmarked`, Finalizadas e Rotinas → `reviewed`). **Mudança para o cliente antigo:** como toda thread nasce em
   Aguardando revisão, a leitura antiga de uma execução recém-terminada passa de `reviewed` para `to_review`, e `skipReview` de
   `true` para `false`; o Android e o desktop que já existem seguem funcionando, mas a execução aparece como "Para revisar"
   até a pessoa a decidir. Uma
   execução ainda aberta continua recusando a decisão pela rota antiga (409), como antes; a rota da thread não tem essa regra,
   porque a decisão é da thread.
6. **O web e o Android** (paridade): o link "Execuções" (o robô) toma o lugar do check no topo do chat e leva a
   `/{userId}/execucoes`, que passa a ser a lista de threads em grupos (Aguardando revisão, Rotinas, Reservadas, Finalizadas;
   o grupo Recentes saiu com a emenda de 2026-12-13), com a thread aberta em `/execucoes/threads/{id}` (os controles Aguardar revisão, Reservar, Finalizar e Limpar, e as
   execuções, cada uma com o seu status). A barra inferior volta a ter três abas e o botão do assistente. `/execucoes/{runId}`,
   `/execucoes/agendadas*` seguem; a tela de resumo da conversa (`/conversas/{id}`) saiu (2026-12-13, decisão do dono): "Abrir a conversa" da thread e a gaveta "Em andamento" abrem a conversa no chat; o deploy continua sendo uma execução (de uma thread só dele).

## Alternativas rejeitadas

- **Uma coluna `situation` em `agent_conversations`.** A rotina, o pedido solto e a execução de voz não são conversa, e a
  rotina precisa de uma casa que sobreviva aos disparos. A thread cobre os quatro casos com uma tabela e uma regra.
- **Migrar as rotas e os DTOs de uma vez.** Quebraria o Android e o desktop publicados; a tradução de leitura e escrita é
  pequena, tem testes, e sai quando os clientes passarem à rota da thread.
- **O `diario` como padrão das threads.** Era a escolha do implementador; o dono pediu o `Geral` (separa o que a IA fez do
  diário pessoal). O `diario` segue sendo o padrão de tarefas e artefatos criados pela pessoa ou pelo agente sem projeto.
- **Guardar o status na thread.** Duas fontes para o mesmo fato; o status da thread é o da última execução, lido junto.
- **Uma thread por disparo da rotina.** A lista ficaria cheia de uma linha por disparo, que é o que a ADR 0036 já evitou.

## Consequências

- A decisão de revisão deixou de ser dado da execução e da conversa: o `meta.situation` e `skipReview` antigos só são lidos
  pela migration. Quem gravava neles, grava na thread.
- `Revisada` (o padrão da ADR 0042) deixou de ser "sem situação": é **Finalizadas** (2026-12-13). O botão **Finalizar** é a
  decisão de que não vai rodar de novo nem ser revista; é novo.
- **Toda thread nasce em Aguardando revisão** (emenda de 2026-12-13, decisão do dono: a primeira decisão, "Nada entra
  sozinho em Aguardando revisão", foi revertida; a lista tem quatro situações e nenhuma thread fica de fora). Quem escolhe
  outra é a pessoa, ou a thread da tarefa agendada, que nasce em Rotinas ou Reservadas. A migration 0002 não muda e não há
  migration de dados: a linha com situação nula é lida como Aguardando revisão.
- O projeto padrão é o `Geral` (decisão do dono), e vale para a **thread e a execução**; a tarefa ou o artefato que o agente
  cria sem projeto continua caindo no `diario` (regra de domínio, ADR 0042, item 6). As threads já criadas em
  desenvolvimento com o `diario` ficam como estão. Trocar é mudar a função `defaultProject` que a API e o worker injetam.
- Uma execução em `agent_runs` sem thread é erro de integridade (o gatilho aborta a escrita). Quem cria execuções fora do
  `insertRun` precisa passar `threadId`, `conversationId` ou `originRunId`.
- O app.db não muda (a migration 0020 segue igual). O `agents.db` ganha a 0002, que preenche o que existe: conversas viram
  threads de mesmo id, cada tarefa agendada vira uma rotina com as execuções dela, e cada execução restante vira a própria
  thread.
- `docs/runbook/agent-runs.md` tem as rotas, a tradução e como conferir.

## Emenda (2026-12-14): as situações em abas e o gesto com paradas

Decisão do dono (spec `.scratch/swipe-paradas/README.md`, a mesma revisão da [ADR 0047](./0047-cinco-status-de-tarefa-de-pessoa.md)).
A lista de threads deixa os grupos empilhados e passa a quatro abas, na ordem Aguardando revisão, Reservadas, Rotinas,
Finalizadas: só uma aberta (entra em Aguardando revisão), a aberta escreve o nome, as outras mostram o glifo e a contagem,
e a vazia continua na faixa com zero. A faixa "Em andamento" segue acima delas. O glifo de Aguardando revisão passa a ser o
círculo com um ponto no centro (o mesmo de Em aberto nas tarefas), no lugar do olho. O gesto da linha é o das tarefas: a
linha anda até a parada (84 px), soltar nela escolhe (Finalizar à direita, Reservar à esquerda; Reservadas e Finalizadas
voltam a Aguardando revisão), e a confirmação tem os quatro tempos, com a gravação partindo ao soltar. A thread só tem uma
parada por lado. Situações, rotas e regras desta ADR não mudam; rotina e agendada de uma vez seguem sem deslizar.
