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

## O contrato (`destination.ts`)

- `Destination { name; run(ctx): Promise<TurnOutcome> }`.
- `TurnContext`: `run`, `turn` (payload), `store`, `signal`, `updates`, `domain`, `model`, `providers`, `history()`,
  `setPhase()`, `runAgent()`, `completeStructured()`. **O fence (a posse do job) nao sai do contexto**: toda escrita do
  turno passa por `updates`, `runAgent` ou `completeStructured`, que o conferem; um worker que perdeu o lease nao grava
  (`LeaseLostError`). Nao grave no `agents.db` por fora deles.
- `ctx.updates` so escreve o vocabulario do produto (`routing.decision`, `step.started|finished`, `entity.touched`,
  `usage`, `progress`, `title`, `answered.by`, `voice.parsed`), validado pelo esquema de `@repo/contracts/agent-runs`.
  O ciclo da execucao (`run.*`, `job.*`) e a conversa do pi (`message`, `text`, `tool.*`) sao do runtime (`runAgent`).
  - `withStep(init, fn)` abre e fecha o passo (`completed`, `failed` ou `cancelled`); `startStep` devolve o passo para
    fechar com resultado (`finish("completed", { result })`, o `RequestStepDto.result` da consulta).
  - `touched(entity)` registra `entity.touched` uma vez por `(kind, id, operation)` na execucao, tambem entre novas tentativas.
- `ctx.domain`: `workspace`, `database` (o `app.db`, para o SQL da consulta) e `capability()` (a capability de dominio ja
  ligada a usuario, projeto e execucao; marca a IA que escreve com o modelo do turno e registra `entity.touched`).
- `ctx.model`: `requested` (`payload.model`), `fallback` (ambiente + esforco padrao), `choice` e `resolve(choice?)`, que
  entrega o modelo do pi (`RunFailedError` sem nova tentativa se indisponivel). `claude_code` nao passa pelo pi.
- `ctx.history()`: a pergunta e a resposta dos ultimos 20 turnos que terminaram antes deste, na ordem.
- `ctx.providers`: o registro de `ProviderTurn` para o ramo de modelo. `ProviderTurn { providers; run(ctx, request) }`,
  com `request = { choice, prompt, history }`; quem roda o turno escreve `usage`, `answered.by` e o rastro pelo `ctx`.

Idempotencia: o destino pode rodar de novo (nova tentativa, retomada). Escritas em `app.db` levam a chave derivada de
`runId` e `toolCallId` (`agentWriteKey`); atualizacoes do log nao sao desduplicadas (so `touched`).

## Quem edita o que (cada fatia, um arquivo)

Os destinos e provedores ja estao ligados em `wiring.ts` por arquivos que hoje falham a execucao com
"not implemented yet" (sem nova tentativa). A fatia dona troca o corpo do **seu** arquivo; `wiring.ts` nao muda.

| Fatia | Arquivo | O que e |
| --- | --- | --- |
| S09 | `route.ts`, `destinations/agent.ts` | roteadora (`decideRoute`, `routing.decision`), prefixos, titulo; destino do agente geral |
| S10 | `destinations/query.ts` | consulta (`query_sql`, `step.finished` com `result`) |
| S11 | `destinations/write.ts` | escrita de entidades (`apply_changes`, `entity.touched`) |
| S12 | `destinations/config.ts`, `destinations/model.ts`, `providers/pi.ts` | configuracao, modo modelo e provedores do pi |
| S13 | `providers/claude-code.ts` | provedor `claude_code` |

Testes: `registry.test.ts` (registro), `updates.integration.test.ts` e `context.integration.test.ts` (escritor e contexto
sobre `agents.db` e `app.db` de verdade), `chat-turn.integration.test.ts` (o handler no laco do worker) e
`test/agent-runs/chat-turn.test.ts` (a costura API + worker). `testing.ts` tem o destino `echo`, **so para testes**: nao
esta em `DEFAULT_DESTINATIONS`; os testes o registram por `createAgentsContext({ chatTurn })`.
