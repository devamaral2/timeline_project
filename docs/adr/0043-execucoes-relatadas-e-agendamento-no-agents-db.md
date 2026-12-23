---
status: accepted
date: 2026-12-12
---

# Deploy, chat local, conteúdo guardado e tarefa agendada são execuções do `agents.db`

Emenda as ADRs [0021](./0021-conteudo-guardado-como-tipos-de-agente-fora-da-agenda.md) (conteúdo guardado),
[0031](./0031-tarefa-de-deploy-relatada-pelo-pipeline.md) (tarefa de deploy),
[0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (chat local) e
[0036](./0036-tarefa-agendada-e-execucao-agendada.md) (tarefa agendada): o que cada uma decidiu sobre o protocolo, a
chave, a regra de tempo e os limites segue valendo; **o que mudou é onde o registro mora**, de tarefa de agente do `app.db`
para execução do `agents.db` ([ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md)), e quem a varre, do processo da
API para o worker ([ADR 0039](./0039-dois-bancos-e-dois-processos.md)). Cada uma das quatro ADRs ganhou uma nota no topo.

## Contexto

Quatro fluxos produziam tarefas `actor = 'agent'` em `app.db` sem passar por um LLM da API: o pipeline local de deploy, o
chat que o desktop relata do Claude Code da máquina, o botão da extensão e o "Adicionar vídeo" (conteúdo guardado), e a tarefa
agendada com as execuções dela. Com a tarefa só de pessoa, esses registros precisavam de outro lar que a tela de **Execuções**
lesse como lê as outras execuções, sem o `actor` nem os onze status de agente.

## Decisão

1. **Uma execução relatada é uma `agent_run` sem job.** Quem a relata (o pipeline, o desktop, a API, ao receber o conteúdo)
   a abre com `recordRun` (idempotente por `external_key`, único por usuário e `kind`) e a fecha com `settleRun`, uma vez só: um
   relato atrasado nunca reabre uma execução terminada. O estado de um deploy é um `payload` regravado (`setPayload`), não um
   log de acréscimo. Nenhum worker pega essas execuções: não há handler para o `kind`.
2. **Deploy** (`kind` `deploy`): `external_key` é o `runId` do pipeline (um UUID; dois deploys do mesmo commit são duas
   execuções), `payload` é o retrato do pipeline, `meta` leva `{ title, commit }`. Os status são `running`, `succeeded` e
   `failed`; "interrompida" é `failed` com fase `interrupted`. As rotas de relato (`PUT /api/deploy-report/runs/:runId` e
   `.../steps/:stepId/log`, por deslocamento, até 8 MiB por execução com o miolo descartado) e a chave `deploy:report` não
   mudaram, e o pipeline não foi tocado. A leitura é `GET /api/agent-runs/:runId/deploy` e `.../deploy/steps/:stepId/log`
   (quem não é o dono recebe 404; antes 403). O log guarda-se em `agent_run_logs` e `agent_run_log_chunks`, que não são o log
   de atualizações. A varredura do worker (`reported-runs`) fecha como interrompida uma execução `running` sem relato há 10
   minutos e apaga o texto dos logs com 30 dias.
3. **Chat local** (ADR 0032): a conversa é um `agent_conversations` de `kind = local` com `external_key` `programa:sessão` (o
   programa da máquina e o id da sessão nele), e cada turno é uma execução `local-chat-turn` (`external_key` `programa:turno`). `PUT
   /api/requests/local/:sessionId` não mudou, e o status que o desktop manda vai **como veio** em `phase` (`preparing`,
   `running`, `waiting`, `completed`, `failed`, `cancelled`, `interrupted`), porque a resposta do relato repete esse conjunto e
   o desktop ordena por ele. A varredura (5 minutos sem relato fecha o turno `failed` com fase `interrupted`) é do worker. Só
   o desktop de origem continua a conversa; a API não executa o `claude` para uma conversa `local` (a ADR 0037 é de outro
   caminho: o provedor `claude_code` do modo modelo). Cancelar um chat local pela API é 409 ("só no desktop").
4. **Conteúdo guardado** (ADR 0021): a página guardada é uma execução `save-content`, e o pedido de transcrição, uma execução
   `transcription`; o documento que nasce no `app.db` leva `created_by_run_id`. A ordem é a do item 5 da ADR 0039 (a execução
   primeiro). O pedido de transcrição tem fases (`placing`, `awaiting_transcription`, depois `delivered` ou `failed`) e a
   chave `dia:vídeo:n`. O serviço local de transcrição (ADR 0029) é um reclamante a mais da fila: a rota da API reserva o job
   `transcription` com lease de 5 minutos e até 5 tentativas, e o worker não o pega. A entrega fecha a execução `transcription`
   e enfileira a `transcription-format` (a formatação com o Haiku, que passou da API para o worker) **na mesma transação**.
   Eles aparecem em `GET /api/requests/:id` como `save_content` e `save_content_with_transcription`, e não em `GET /api/requests`.
5. **Tarefa agendada** (ADR 0036): é um agente (`agents`: nome, instrução em `config.instruction`, projeto) mais uma linha de
   `agent_schedules` (o agendamento, no fuso, `next_run_at`, `retry_at`, `attempt`, a execução em aberto). **O id da tarefa
   agendada é o id do agente.** Cada vez que roda é uma execução `scheduled-run` (`agent_id`, `meta { scheduledTaskId,
   attempt }`). Valem as regras da ADR 0036: mínimo de 15 minutos, no máximo 20 ativas por usuário, os horários perdidos
   viram uma execução só, nunca duas abertas. A varredura do worker faz duas coisas: arma a nova tentativa das que falharam
   (até 4 ao todo, 5 minutos depois, **só quando a execução não tocou em nada** — não há `entity.touched` no log — e não foi
   cancelada nem a tarefa editada depois) e reclama o que venceu (`claimDue` cria a execução e move o `next_run_at` numa transação
   só). O job tem até 3 tentativas de retomada em cima disso: no pior caso, 3 por tentativa de execução, 12 no total. O
   status da tarefa agendada (aguardando, em execução, terminada) é derivado do agendamento e da última execução, não
   gravado; excluir cancela a execução aberta. As rotas `/api/requests/scheduled*` continuam, e o chat ganhou a ferramenta de
   criar tarefa agendada (capability `scheduling`).
6. **O que cada uma deixa de ser:** nenhuma é tarefa de pessoa nem de agente do `app.db`, nenhuma entra na agenda, na lista de
   Tarefas, na gaveta de execução da lista (as da gaveta são as conversas, ADR 0042) nem no MCP (`list_tracked_tasks` não lista
   deploy). Aparecem na tela de **Execuções** pelo `kind`, e cada uma abre o corpo próprio dela (o deploy com as sessões e as
   etapas, a agendada com "Tentativa n" e o link para a tarefa).

## Alternativas rejeitadas

- **Manter essas tarefas em `app.db` com `actor = 'agent'`.** Conserva as telas, mas mantém no domínio o `actor`, os onze
  status, `task_entries`, o chat local e as colunas de agendamento, e obriga o domínio a saber de quatro fluxos de IA.
- **Reportar esses fluxos como execuções com job.** O pipeline e o desktop não são o worker: um job faria o worker tentar
  executar o que já aconteceu.
- **Reaproveitar o log de atualizações para o log de etapas do deploy.** São até 8 MiB por execução, com truncamento do miolo;
  o log de acréscimo é para o que o cliente segue por cursor.

## Consequências

- A tela de **Execuções** e a leitura de uma execução por `kind` são o único lugar onde esses fluxos aparecem; o Android tem a
  versão mínima (deploy, tarefa agendada e as execuções por `kind`).
- Cancelar uma tarefa agendada ou um deploy pelo caminho antigo (`/api/requests/:id/cancel` num deploy) não existe: o deploy
  não se cancela, e a agendada se exclui.
- Excluir uma tarefa agendada de verdade (o agente) perde o registro "criada de" que o domínio guardava (o túmulo).
- A frequência das varreduras vem de `WORKER_DEPLOY_SWEEP_MS` (todas as de execuções relatadas, uma por feature) e de
  `WORKER_SCHEDULED_SWEEP_MS` (as tarefas agendadas).
