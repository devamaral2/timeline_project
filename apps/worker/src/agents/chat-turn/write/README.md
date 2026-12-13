# write: o destino de escrita de entidades (S11)

Substitui o agente `entity` do pipeline antigo (`request-entity-worker`, `request-entity-changes`, `agents/entity.md`). O
destino fica em `../destinations/write.ts`; o resto desta pasta e dele.

## Fluxo

1. O modelo e o do turno (`requested`, ou o padrao do ambiente se pediu `claude_code`, que nao e do pi).
2. `write-context.ts` monta o contexto curto do `app.db`: os nomes dos projetos, as tarefas de ontem, hoje e amanha e as
   acompanhadas em aberto, os artefatos recentes e as series (com o **id** e a cadencia nos nomes da ferramenta: o modelo nao
   tem como listar series, so enxerga estas). O "agora" e o da criacao da execucao, entao uma nova tentativa ve o mesmo contexto.
3. `write-prompt.ts` (um `.ts` porque o `tsc` do worker nao copia `.md` para o `dist`) tem as instrucoes (o `entity.md`
   reescrito para ferramenta: **omita** o que nao muda, em vez de `null`) e a mensagem do usuario (pedido + candidatos).
   Os exemplos do prompt sao objetos exportados (`WRITE_EXAMPLES`) e o teste os passa pelo `apply_changes` de verdade.
4. `write-capability.ts` reduz a capability de dominio a `apply_changes`, `list_tasks` e `list_artifacts` (ficam de fora
   `create_*` e `update_*`, para a escrita sair inteira num lote) e recusa uma segunda chamada DIFERENTE de `apply_changes`
   na execucao (cada `toolCallId` e uma chave de idempotencia nova). Repetir a mesma chamada (nova tentativa) passa.
5. O passo `entity` ("Criando e atualizando registros") abre, o modelo roda e o passo fecha `completed`. Se nenhum
   `apply_changes` deu certo (lido da transcricao, para valer na retomada), o passo fecha `failed` com `errorCode: "empty"` e
   a execucao falha sem nova tentativa. O texto da resposta do modelo e o texto do turno.

`entity.touched` vem da capability de dominio (`ctx.domain.capability()` liga o `RunUpdatesPort`); cada linha criada em
`app.db` leva `created_by_run_id` e `idempotency_key` (`agentWriteKey`).

## O que o pipeline antigo fazia e o novo nao

- Lista de ids permitidos para alteracao (`target_unknown`): o dominio ja escopa por usuario, um id chutado nao toca dados de
  outro; um id que nao existe falha na ferramenta, sem gravar.
- A consulta SQL de uma rodada extra: o modelo usa `list_tasks` e `list_artifacts`.
- Os codigos `nothing_to_change` e `not_found`: o passo so distingue `empty` (nenhum lote gravado).
