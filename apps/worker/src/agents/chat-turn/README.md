# chat-turn: o turno de conversa no worker

Um turno de conversa e uma execucao (`agent_runs.kind = "chat-turn"`, D4 do plano da #352): `concurrency_key` = id da
conversa (os turnos dela rodam um por vez), `dedupe_key` = `turnId`. O payload e o de `@repo/contracts/agent-runs`
(`ChatTurnPayload`: `text`, `route` `steps|model`, `context?`, `model?`). O resultado da execucao e o `TurnOutcome`
(`{ text }`): e o que o proximo turno le como a resposta deste.

## Fluxo

`chat-turn.ts` (`createChatTurnHandler`, registrado em `agents/index.ts`) faz, nesta ordem:

1. valida o payload (`RunFailedError` sem nova tentativa se invalido);
2. monta o `TurnContext` (`context.ts`);
3. `resolveDestination(ctx)` (`route.ts`) devolve o nome do destino; o registro (`registry.ts`) o acha ou falha sem nova tentativa;
4. `destination.run(ctx)` devolve o `TurnOutcome`; sem `text`, a execucao falha.

O `text` pode trazer uma tela gerada (bloco `openui-lang`, ADR 0073): a secao do prompt vem de `@repo/generative-ui`, e quem
monta o prompt de um destino decide se a inclui (agente geral, consulta e modo modelo incluem; a execucao agendada nao).
No agente geral ela vem logo depois das instrucoes do agente ou do papel.

Os **tipos da pessoa** (ADR 0074, `../custom-artifact-capability/`) sao um extra do turno de conversa: o agente geral recebe as
quatro ferramentas em todo papel e no caminho do Gmail; o `write` recebe so `list_custom_types` e `save_custom_record`. Eles
nao estao em `chatCapabilities` de proposito: o modo modelo usa aquela lista. O que e lido passa pela conferencia de conteudo
(`screenedCustomArtifacts`, origem `app`); o recibo de uma gravacao nao.

O turno com `continues` no payload (ADR 0095) quem abre e o worker, depois que a pessoa decide os pedidos de aprovacao: o
`text` dele e do produto, o destino e o do turno que perguntou (sem o Roteador), e `turnRequest(ctx)` (`turn-request.ts`) da o
texto e os resultados emoldurados. O destino que responde a um turno assim le o pedido por ela, nao por `ctx.turn.text`.

## O contrato (`destination.ts`)

- `Destination { name; run(ctx): Promise<TurnOutcome> }`.
- `TurnContext`: `run`, `turn` (payload), `store`, `signal`, `updates`, `generalAgent`, `domain`, `scheduling`, `model`,
  `providers`, `history()`, `setPhase()`, `confirmLease()`, `runAgent()`, `completeStructured()`. **O fence (a posse do job) nao sai do contexto**: toda escrita do
  turno passa por `updates`, `runAgent` ou `completeStructured`, que o conferem; um worker que perdeu o lease nao grava
  (`LeaseLostError`). Nao grave no `agents.db` por fora deles.
- `ctx.updates` so escreve o vocabulario do produto (`routing.decision`, `step.started|finished`, `entity.touched`,
  `usage`, `progress`, `title`, `answered.by`, `voice.parsed`, e os tres da montagem do papel do agente geral, ADR 0051:
  `role.applied`, `capability.unavailable` e `mcp.connected`), validado pelo esquema de `@repo/contracts/agent-runs`.
  O ciclo da execucao (`run.*`, `job.*`) e a conversa do pi (`message`, `text`, `tool.*`) sao do runtime (`runAgent`).
  `ctx.updates` tambem e o `TouchedRecorder` (a porta `RunUpdatesPort`): `recordTouched({ runId, toolCallId, entities })`
  grava o `entity.touched` do que uma tool tocou, idempotente por `(runId, toolCallId)`; o agente geral o usa para as tools do
  app que chegam pelo MCP (`capabilities/app.ts`, `onTouched`).
  - `withStep(init, fn)` abre e fecha o passo (`completed`, `failed` ou `cancelled`); `startStep` devolve o passo para
    fechar com resultado (`finish("completed", { result })`, o `RequestStepDto.result` da consulta).
  - `touched(entity)` registra `entity.touched` uma vez por `(kind, id, operation)` na execucao, tambem entre novas tentativas.
- `ctx.generalAgent`: o `GeneralAgentEnvironment` do worker (`general-agent/environment.ts`): os papeis, as skills, os MCPs
  externos, o emissor do token do auth (`AUTH_INTERNAL_URL`, ADR 0061) e o
  computador de cada pessoa (ADR 0064: o auth o liga e responde o endereco; no modo local, `AGENT_LOCAL_BOX_URL`). `mountRole` o le para montar o papel de quem o Roteador escolheu;
  `ctx.confirmLease()` renova a posse do job antes de uma escrita fora do banco.
- `ctx.domain`: `workspace`, `database` (o `app.db`, para o SQL da consulta) e `capability()` (a capability de dominio ja
  ligada a usuario, projeto e execucao; marca a IA que escreve com o modelo do turno e registra `entity.touched`).
- `ctx.scheduling` (S26): `capability()` devolve a capability `scheduling` (`create_scheduled_task`, em `../scheduling-capability/`), ligada
  a usuario, projeto e execucao do turno e com a posse do job (a tarefa so e gravada se o worker ainda tem o job e o cancelamento
  nao foi pedido, na mesma transacao). **Quem monta o chat a monta** (o agente geral em `destinations/agent.ts` e o modo modelo
  do pi em `model/pi-turn.ts`); a execucao agendada (`scheduled-tasks/scheduled-run.ts`) **nao**: uma tarefa agendada nao cria
  outra por dentro (teste de invariante em `scheduled-run.integration.test.ts`). O prompt vem da propria capability
  (`instruction`), nao de `GENERAL_AGENT_INSTRUCTIONS`, que a execucao agendada tambem usa. Idempotente por `runId:toolCallId`
  (`agent_schedules.meta.createdFrom`); o teto de 20 ativas e o intervalo de 15 minutos voltam como texto para o modelo explicar.
- `ctx.model`: `requested` (`payload.model`), `fallback` (ambiente + esforco padrao), `choice` e `resolve(choice?)`, que
  entrega o modelo do pi (`RunFailedError` sem nova tentativa se indisponivel). `claude_code` nao passa pelo pi.
- `ctx.history()`: o historico da conversa por orcamento de tokens (`history.ts`, item 6.4 do TDD do servico do agente): as trocas
  que terminaram antes deste, da mais nova para tras ate `historyBudgetTokens` (padrao 30.000), mais o resumo da conversa
  (`agent_conversations.meta.summary`, com `summarizedThroughTurnId`) como primeira entrada (`role: "summary"`). O resumo e gerado
  quando as trocas de fora passam de `summaryTriggerTokens` (padrao 30.000) ou pelo `/compact [instrucao]`, que o handler atende
  antes do Roteador e responde com uma linha. Os dois numeros sao parametro (`ChatTurnHandlerOptions.history`).
- O que vai ao modelo sem ser o pedido de agora (ADR 0080): o destino poe o historico (`historyBlock`) e os registros do app, ja
  emoldurados (`frameContent`), no `context` do `runAgent`, e no `prompt` o agora e o pedido. O prompt de sistema fica fixo entre
  turnos.
- `ctx.providers`: o registro de `ProviderTurn` para o ramo de modelo. `ProviderTurn { providers; run(ctx, request) }`,
  com `request = { choice, prompt, history }`; quem roda o turno escreve `usage`, `answered.by` e o rastro pelo `ctx`.

Idempotencia: o destino pode rodar de novo (nova tentativa, retomada). Escritas em `app.db` levam a chave derivada de
`runId` e `toolCallId` (`agentWriteKey`); atualizacoes do log nao sao desduplicadas (so `touched`).

## Quem edita o que (cada fatia, um arquivo)

Os destinos e provedores ja estao ligados em `wiring.ts` por arquivos que hoje falham a execucao com
"not implemented yet" (sem nova tentativa). A fatia dona troca o corpo do **seu** arquivo; `wiring.ts` nao muda.

| Fatia | Arquivo | O que e |
| --- | --- | --- |
| S09 | `route.ts`, `routing-agents.ts`, `destinations/agent.ts` (e `commands.ts`, `fast-db/`, `title/`, `prompts/`) | Roteador (`decideRoute`, `routing.decision`), prefixos, titulo; destino do agente geral |
| S10 | `destinations/query.ts` | consulta (`query_sql`, `step.finished` com `result`; `answered.by` e `usage` por rodada, como a escrita) |
| S11 | `destinations/write.ts` | escrita de entidades (`apply_changes`, `entity.touched`) e registro num tipo da pessoa (`save_custom_record`); criar e mudar o tipo e do `agent` (`custom-artifact-capability`, ADR 0074) |
| S12 | `destinations/config.ts`, `destinations/model.ts`, `providers/pi.ts` | configuracao, modo modelo e provedores do pi |
| S13 | `providers/claude-code.ts` | provedor `claude_code` |

Testes: `registry.test.ts` (registro), `updates.integration.test.ts` e `context.integration.test.ts` (escritor e contexto
sobre `agents.db` e `app.db` de verdade), `chat-turn.integration.test.ts` (o handler no laco do worker) e
`test/agent-runs/chat-turn.test.ts` (a costura API + worker). `testing.ts` tem o destino `echo`, **so para testes**: nao
esta em `DEFAULT_DESTINATIONS`; os testes o registram por `createAgentsContext({ chatTurn })`.

## O Roteador, o titulo e o agente geral (S09)

**Roteamento (`route.ts`, `createResolveDestination`; em producao, sobre a porta `freeModel` do handler).** A ordem do turno e
sanitizador, Roteador, agente. O que o handler chama para escolher o destino (ADR 0075):

- rota `model` do payload: destino `model`, sem Roteador e **sem** `routing.decision` (o contrato da decisao so tem
  `query|write|config|agent|ask`);
- texto com o prefixo `fallback:`: decisao forcada (`forcedDecision("agent")`, `source: "forced"`), o Roteador nao e chamado (o mesmo com o `/email`);
- texto que abre com o comando de uma skill ou de um servidor MCP (`calledCommand` em `called-command.ts`, ADR 0106), fora da
  conversa com o Gmail: vai a um agente que o tem (`commandDecision`, `reason: "command"`). Um dono so: direto a ele, sem o
  Roteador. Varios: o Roteador escolhe so entre eles (`onlyAgents`) e nao pergunta; sem resposta dele, o ultimo que respondeu na
  conversa ou o primeiro da lista. Quem responde le junto do pedido o que foi chamado, ou que ficou sem isso (`commandNote`).
  Ninguem pode atender (skill desligada em todos, conversa com o Gmail, servico sem chave no vault): `refusedCommand` responde por
  que, antes do Roteador. O agente no Claude (local) nao conta como dono (`runsOnLocalClaude`): sem outro, o texto segue ao Roteador
  como foi escrito;
- antes de tudo, no handler, o sanitizador (`@repo/sanitizer`) falha com `sensitive_data` o texto com dado sensivel, em
  qualquer rota (`../sensitive-data`);
- senao `decideRoute` (`@repo/routing`) com o modelo barato na nuvem como porta (`../free-model`, spec #432). O worker le a
  cada pedido os agentes da pessoa que recebem pedidos (`routing-agents.ts`, do `app.db`, com o texto livre sanitizado de novo)
  e passa o pedido anterior da conversa com o nome de quem o respondeu, os dois como dados. O rotulo `SENSIVEL` falha a
  execucao com `sensitive_data` e o tipo `other` (sem nova tentativa, sem `routing.decision`); `consulta`, `registro` e
  `config` escolhem o destino; `agente_1`, `agente_2`... vao ao `agent` com o retrato do agente (`agent`) e o acesso dele
  (`role`); `conversa` vai ao `agent` como `researcher`, sem agente. Sem resposta (`reason: "router_no_key"`,
  `router_no_provider`, `router_unavailable`, `router_timeout`, `router_out_of_list`) ou com o agente removido enquanto o
  Roteador escolhia (`agent_removed`), responde a Conversa: `agent` como `researcher`, nunca codigo. O `registro` que manda
  criar ou mudar um tipo de artefato (`asksForArtifactType`, no pedido ou no pedido original de uma pergunta) tambem vai a
  Conversa (`reason: "artifact_type_request"`): a escrita nao cria tipo;
- **pergunta** (#514): com agentes, numa conversa e sem pergunta no turno anterior, o rotulo `perguntar` leva ao destino `ask`
  (`destinations/ask.ts`). A decisao guarda a pergunta e as opcoes ja mascaradas; `ctx.ask` as poe em `run.meta.askUser` e
  grava a fala, e a execucao acaba `awaiting_user`, como a do `ask_user`. Se a segunda chamada falhar, responde a Conversa
  (`question_<motivo>`);
- **resposta a pergunta**: a opcao tocada (`payload.answerTo`) vai direto a quem a atende, sem o Roteador (`source: "forced"`;
  agente removido vira a Conversa com `agent_removed`); a resposta escrita volta ao Roteador com o pedido original, a pergunta
  e as opcoes, sem o rotulo `perguntar`. Nos dois casos a decisao guarda `replyTo`, o pedido original chega a quem responde pelo
  historico da conversa e o caminho rapido do banco fica de fora (ele leria so a resposta). A pergunta segue em aberto
  enquanto todo turno depois dela falhar ou for cancelado: a API aceita a opcao de novo, a resposta escrita procura a pergunta
  por cima desses turnos e nada se pergunta outra vez;
- a conversa com o Gmail ligado nao leva agentes ao Roteador: ela roda sem papel e sem agente;
- numa nova tentativa vale a decisao gravada, com o retrato: o agente mudado ou removido depois nao muda o turno;
- comando do servidor (`/email`, `/compact`) desligado no ultimo agente que respondeu na conversa: `refusedCommand`
  (`agent-commands.ts`, ADR 0096) responde em texto que ele esta desligado, sem rodar o comando nem marcar o Gmail;
- o titulo da conversa so e pedido ao modelo depois que o Roteador aceitou o texto;
- `config` sem modo modelo (a pessoa sem modelo que de para usar, ou o pi nao resolve o modelo/credencial) vira `agent`, numa
  unica decisao `source: "fallback"`, `reason: "model_unavailable"`, que guarda o rotulo e o modelo do Roteador;
- grava **uma** `routing.decision` por turno (`toRunUpdate`), com a fase `routing` enquanto decide e `null` depois.

O nome devolvido e o do destino registrado: `agent`, `query`, `write`, `config` (S10, S11, S12) e `ask`. **Quem le o texto do usuario usa
`promptOf(ctx.turn.text)` (`commands.ts`)**, nunca `ctx.turn.text` cru: ele tira o prefixo `fallback:` e um `/app` que o cliente
deixou no comeco. (Os comandos de modo, `/modelo`, `/claude`..., o cliente resolve antes de enviar e escolhe a `route`.)

**Registro num tipo da pessoa (`fast-db/own-types.ts`).** O caminho rapido da escrita nao grava registro: quem tem tipos proprios
(ADR 0074) e pede algo que pode ser um registro vai direto ao agente de escrita, sem perguntar ao modelo barato, para a resposta
dele nao virar uma tarefa ou uma nota. Decide o codigo, sobre o texto do pedido, e erra para o lado do agente, que so custa
tempo. Fora da agenda basta um numero que nao seja horario, o objeto na conversa ("guarda a de dezembro") ou uma palavra do
nome de um tipo, pelo radical ("escalei" cita "Escalada"). Num pedido de agenda o numero e o nome sao os do compromisso ("marca
escalada sabado as 9h" continua virando tarefa): so varios dados que cabem nos campos de um mesmo tipo, ou o nome inteiro com
uma medida dele, o tiram dali. Sem tipos proprios nada muda, e os nomes dos tipos nao entram em prompt nenhum do caminho rapido.
Se a conferencia nao respondeu e os tipos ficaram retidos, a escrita nao grava nada num pedido desses (ou no pedido original,
quando o turno responde uma pergunta do Roteador) que cite um tipo ou traga
um dado que cabe nele: responde que nao conseguiu ler os tipos agora. "Comprar 3 livros" segue sendo escrito.

**Caminho rapido do banco (`fast-db/fast-query.ts`, `fast-db/fast-write.ts`).** Os destinos `query` e `write` pedem antes ao
modelo barato na nuvem (porta `SchemaCompletion`, `ctx.freeSchema`, o mesmo modelo e a mesma chave da roteadora: os do app
ou os que a pessoa escolheu, `ctx.routerCredential`, #481) um comando de
formato fechado (`db-intent.ts` de `@repo/routing`): `{ consulta: "agenda", dia: "amanha", ... }`,
`{ op: "criar", nome: "Dentista", dia: "amanha", hora: "09:00", ... }`, `{ op: "concluir", tarefa: 2, ... }`. O app confere cada
campo: campo a mais, tipo errado, texto fora do formato ou data que nao existe contam como falha (uma nova tentativa e desiste);
hora, dia ou projeto que o pedido nao diz, ou uma pergunta que mandaria concluir, deixam o pedido ao agente. A consulta vira um
SELECT pronto no mesmo executor do agente de consulta (o passo `query` fecha com as linhas); a escrita vira UMA chamada de
`apply_changes` da capability de dominio, no passo `entity`, com a chave `fast-write:<runId>`. A resposta e uma frase montada do
resultado. `outro`, a falha, o prazo (8 s por tentativa) e a falta de chave seguem o agente de consulta ou de escrita. Com um
modelo do computador da pessoa (ADR 0107) o caminho rapido nem roda (`leavesToAgent`): quem grava e responde e o modelo escolhido.
Na escrita, a decisao (os argumentos e a frase, ou "fica com o agente", com o motivo quando o modelo nao respondeu) vai para `agent_runs.meta.fastWrite` antes de gravar:
uma execucao repetida nao pergunta de novo e nao grava duas vezes. Os casos estao em `fast-db/eval-cases.ts`; a suite comum os
roda com respostas de mentira (`db-cases.integration.test.ts`) e a avaliacao, com o modelo de verdade, so por
`pnpm eval:modelo` (`test/model-eval`).

**Titulo (`title/chat-title.ts`, `ensureChatTitle`).** Roda junto com a escolha do destino, para qualquer destino (inclusive
`model`), no turno em que a conversa ainda tem so o titulo por codigo da primeira mensagem (`chatTitleOf`) ou nenhum: o modelo
do ambiente (`ctx.model.fallback`, nunca a escolha do usuario) da um nome curto a partir da primeira mensagem; vai para
`agent_conversations.title` (`store.conversations.update`) e para o log (`title`). Um nome que a pessoa escolheu nao se troca; erro
do modelo nao falha o turno. O gasto da chamada sai em `usage` com `purpose: "title"`: soma nos totais, mas nao e rodada do agente. O prompt esta em `prompts/chat-title.ts` (copia do `.md` da API: o `tsc` nao copia `.md` para o `dist`).

**Agente geral (`destinations/agent.ts`).** Com papel (ver "O agente geral com papel, no worker", abaixo) ou, na conversa com o Gmail, so
a capability de dominio (`ctx.domain.capability()`), as do chat e o Gmail: sem leitura de pagina, busca nem sub-agente. Modelo: a escolha do usuario no turno, ou o padrao do ambiente
(`claude_code` nao e do pi: cai no padrao). A conversa anterior (`ctx.history()`) vai na
mensagem, num bloco antes do pedido (`context`). Escreve `progress` ("Analisando o pedido"), e, para provedor do catalogo,
`answered.by` e `usage`; as ferramentas aparecem como passos na leitura (nao ha `step.*` embrulhando o agente).

## O agente geral com papel, no worker (ADR 0050)

O destino `agent` tem um so laco, o `ctx.runAgent` do worker, que grava a transcricao e o log e e dono da posse do job, do
cancelamento e da retomada. Ele roda por dois caminhos (`destinations/agent.ts`):

- **Com papel** (`runRole`): quem o Roteador escolheu traz o acesso (`organizador`, `researcher` ou `coder`, ADR 0075;
  `recordedResponder`) e `mountRole` (`general-agent/role-run.ts`) monta o que ele usa. O nome e o "Como trabalhar" do agente
  da pessoa entram nas instrucoes depois das regras do papel. O que o papel usa: capabilities, MCPs externos, skills, codemode, o `ask_user` do turno e as tools
  do app pelo MCP (ADR 0053). As ferramentas de arquivo, shell e navegador do `coder` rodam no box do usuario da execucao
  (`apps/agent-box`, ADR 0057); o resto roda no proprio worker. O `ask_user` guarda a pergunta em `run.meta.askUser` e o handler a le com
  `askedQuestion`.
- **Recursos do agente** (`general-agent/features`, ADR 0096): dentro do papel, so chegam ao modelo as ferramentas, os MCPs e as skills
  que a pessoa deixou ligados no agente, e o `bash` so roda os programas da lista dela. O retrato na `routing.decision` os leva.
  As skills que a pessoa instalou (`person_skills`, ADR 0097) entram junto com as do papel, pelos ids que o agente lista.
- **Conversa com o Gmail** (`meta.gmailEnabled`, `usesGmail` em `gmail.ts`): segue o caminho de antes dos papeis, com a capability
  de dominio e o Gmail do Composio dentro do worker, sem o MCP do app e **sem web** (ADR 0049): o que foi lido volta no historico,
  entao a marca e da conversa e nao se desliga. O turno `/email` a grava antes de o agente rodar. No modo modelo, o pi monta o mesmo Gmail e
  o `claude_code` e recusado (`model/model-mode.ts`). Quem der web a um caminho novo da conversa pergunta antes a `usesGmail`.

Ver `docs/runbook/worker.md` ("The general agent, with roles") e `docs/runbook/agent-box.md`.

## Capabilities do chat e as acoes da conversa (S26b)

`capabilities.ts` (`chatCapabilities(ctx)`) e a **lista unica** das capabilities do turno que nao sao a de dominio: o agente geral
(`destinations/agent.ts`), a escrita (`destinations/write.ts`) e o modo modelo no pi (`model/pi-turn.ts`) a montam com
`capabilities: [..., ...extras]` e `active: [..., ...extras.map(nome)]`. Uma capability nova do chat (a tarefa agendada, S26) entra
na lista, nao em cada destino. `config` passa pelo mesmo `runModelMode` e herda. O `claude_code` usa as ferramentas MCP (S30).

`conversation-actions/` e a capability `conversation-actions`, com as duas ferramentas que o fluxo antigo tinha no MCP da agenda e
na `ConversationActionsFromUseCases` da API:

- `set_conversation_project({ project })`: o nome (ou o id) entre os projetos **do usuario da execucao**; grava
  `agent_conversations.project_id`, como `PUT /api/requests/:id/project`. Nome que nao existe e erro da ferramenta (com os que
  existem), nao muda nada e nunca cria projeto.
- `send_conversation_to_review()`: poe a thread da conversa em Aguardando revisao (`store.threads.setSituation(..., "awaiting_review")`,
  ADR 0045; a thread ja nasce ai, entao a ferramenta serve a conversa que a pessoa reservou ou finalizou e agora quer rever).
- Nenhuma recebe id de conversa: a conversa e a da execucao (`run.conversationId`). Execucao sem conversa nao recebe a capability.
- Idempotencia: o resultado de cada chamada fica em `run.meta` (`conversationAction:<toolCallId>`); repetir a mesma chamada
  (retomada do runtime) devolve o resultado guardado e nao regrava, entao nao desfaz o que a pessoa mudou no app antes da retomada.
  As gravacoes sao absolutas e, como o titulo, usam `store.conversations.update` (a tool call e cercada por `tool.started` e
  `tool.finished`, conferidos pelo lease). Nao ha tipo de atualizacao novo no log: a mudanca aparece na leitura da conversa.

## A conferencia do que entra de fora (`../injection-guard/`)

`context.ts` cria um `createInjectionTripwire` por turno (o agendado faz o mesmo em `scheduled-run.ts`) e passa `guardInternet` no
`TurnContext`. Quem monta ferramentas que trazem conteudo de fora as embrulha: a web (`createCapabilityCatalog`), os MCPs externos,
tudo do box menos `write`, `edit` e `desktop_skills_get` (`mountRole`) e o Gmail (`destinations/agent.ts`, `model/pi-turn.ts`). O
`AGENTS.md` do repositorio tambem e conferido, inclusive o de um clonado no meio da execucao. Cada resultado, e cada mensagem de erro de uma ferramenta, e
partido e cada parte vai ao modelo barato (`../free-model/`), que responde so sim ou nao. No sim a tool falha e o sinal da
execucao aborta com `PromptInjectionError` (o `runAgent` recebe `AbortSignal.any` do sinal do turno com o do tripwire); sem
resposta, o conteudo e retido e o agente e avisado do motivo. Nao ha configuracao que desligue. Detalhes em
[`docs/runbook/worker.md`](../../../../../docs/runbook/worker.md), "The content check".

## A pergunta ao usuario (`ask-user/`, ADR 0046 item 8)

`ask_user({ question })` e a capability `ask-user`, na mesma lista de `chatCapabilities` (agente geral, escrita e modo modelo do pi;
nao o `claude_code`). So existe para execucao com conversa. A ferramenta guarda a pergunta em `run.meta.askUser` e devolve
`terminate` (o laco do pi para depois do lote); `ctx.runAgent` passa `finalAnswer` ao `runAgent`, que grava a pergunta como a
ultima mensagem do assistente. O handler (`chat-turn.ts`) le a pergunta (`askedQuestion`) e devolve `awaitingUser({ text })`: o
`AgentWorker` fecha o job `succeeded` e a execucao `awaiting_user`, sem `finished_at`. A mensagem seguinte da conversa
(`AgentsStore.enqueueTurn`) fecha a antiga como `succeeded`. Uma pergunta por turno; a situacao da thread nao muda.
Teste: `ask-user/ask-user.integration.test.ts`.
