# claude_code: o provedor da assinatura no ramo de modelo do chat-turn

`providers/claude-code.ts` (o slot do S13) so entrega `createClaudeCodeProviderTurn()`; o corpo mora aqui. E o turno do
Claude Code da assinatura (ADR 0037) no lugar do `ModelTurnWorker` + `ClaudeCodeAgent` da API: o laco e do proprio Claude Code
(`@repo/claude-code`), nao do pi, entao ele nao passa por `ctx.runAgent`.

## O que ele faz, nesta ordem

1. Ambiente ligado e dono: lidos de `process.env` a cada turno. `BRAID_CLAUDE_CODE` (`on`/`off`; sem valor, so em
   desenvolvimento) e `BRAID_OWNER_ACCESS_KEY`, a chave de acesso do dono que a maquina guarda (sem ela nunca liga); o dono e o usuario que o
   auth devolve para ela, a cada turno (chave revogada ou auth fora do ar: desligado). Desligado: `RunFailedError` sem nova tentativa. Execucao de
   outro usuario: idem, o `claude` roda com as permissoes do dono e nem abre.
2. Marca de entrega: `answered.by` e gravado antes de a mensagem sair do worker. Uma nova tentativa que o encontra termina com o
   aviso de turno interrompido (sem repetir comandos e edicoes); uma que caiu antes da marca roda normal.
3. Sessao: `agent_conversations.meta.claudeSessionId` guarda o id da sessao do Claude Code; o turno seguinte a retoma e o
   historico nao e reenviado. Sem conversa, nao ha retomada.
4. Agenda: com o emissor do auth (`AUTH_INTERNAL_URL`), o Claude Code ve a agenda pelo MCP do app atraves do repasse do turno (`AUTH_SERVICE_URL/mcp`, ADR 0061); sem ele, nao ve a agenda.
5. Rastro: `message` (no formato do pi), `tool.started` e `tool.finished` por `trace-writer.ts`; `usage` e `answered.by` (o
   modelo que o `claude` diz ter usado) no fim. Depois da entrega toda falha do agente falha a execucao sem nova tentativa.

## Por que `trace-writer.ts` le o fence do job

`ctx.updates.write` so aceita o vocabulario do produto e o fence nao sai do `TurnContext`; `message` e `tool.*` sao do
`runAgent`. Como o laco aqui e outro, o escritor le o job da execucao (`store.jobs.forRun`) no comeco do turno e usa o
fencing token dele em cada `store.log.append`: perdido o lease, o token muda e a escrita e recusada (`LeaseLostError`).
Uma lacuna do contrato do contexto (S09a): o certo seria o `TurnContext` oferecer esse escritor.

## Testes

`claude-code-turn.integration.test.ts` (agents.db de verdade, `claude` de mentira) e `test/agent-runs/chat-turn-claude-code.test.ts`
(a costura API + worker).
