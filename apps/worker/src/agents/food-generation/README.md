# food-generation

O fluxo que substitui o job legado `FOOD_GENERATION_JOB` (ticket #352, fatia S14): `JobHandler` simples, registrado em `agents/index.ts`.

Payload `{ artifactId, expectedRevision, name, description }`. Confere dono, tipo, revisao, descricao, nome e `pending`; sem
isso termina `skipped` sem chamar o modelo. Com isso, `parseFoodDescription` estima itens e receita, os totais sao somados e o
resultado entra por `finishFoodGeneration`, que confere tudo de novo dentro da transacao.

### Cancelar e o conflito do alimento (409)

No legado, `POST /api/requests/:id/cancel` de um pedido de alimento respondia **409** (a web o le como `FoodCancelConflictError`):
cancelar deixaria o alimento `pending` para sempre, e um alimento pendente nao pode ser editado. O handler novo suporta o
cancelamento sem esse risco: o cancelamento e a falha definitiva (erro sem nova tentativa ou ultima tentativa) gravam
`generation: failed` no alimento, que o usuario edita. O worker que desliga ou perde o lease nao grava nada: outro retoma.

A rota de compatibilidade `/api/requests/:id/cancel` (S21) mantem o 409 para execucoes `food-generation`, como a web espera;
`POST /api/agent-runs/:id/cancel` cancela de verdade. Uma execucao ainda na fila, cancelada pela API, nunca chega ao worker e
deixa o alimento `pending`: por isso a rota de compatibilidade precisa recusar tambem esse caso (ou o gatilho do alimento fechar
a geracao como falha).

## O que ainda e do legado

`startFoodGeneration` (dentro do escritor em lote do dominio) continua abrindo o pedido de construcao e o job legado a cada
alimento que nasce pendente, inclusive o da refeicao falada. Ninguem enfileira `food-generation` ainda: trocar o gatilho (com a
execucao criada primeiro, idempotente por `dedupeKey` = id do artefato, como manda a D11) e das fatias de corte (#354). Este
handler nao enfileira nada, para a geracao nao ser paga duas vezes.
