# voice

O fluxo que substitui o job legado `voice-task` (ticket #352, fatia S14): `JobHandler` simples, registrado em `agents/index.ts`.

Payload `{ transcript }` (contrato `voice`). Passos, nesta ordem:

1. `parseSpokenCommand` (`@repo/voice`) sobre o `completeStructured`, com `now` = `run.createdAt` (o instante em que a execucao
   foi aceita) e o fuso `America/Sao_Paulo`;
2. a atualizacao `voice.parsed` no log, **o ponto de retomada**: uma nova tentativa le o comando gravado e nao chama o modelo
   de novo (ele poderia entender outra coisa, e as chaves de idempotencia da tarefa e do artefato deixariam de bater);
3. o lugar dito vira o endereco do mapa (`places.ts`, a mesma regra do `PlaceResolver` da API);
4. a escrita em `app.db`, numa transacao so, com `created_by_run_id` e a chave `agentWriteKey(runId, "voice", posicao)`:
   tarefa de rotina, refeicao (com o alimento pendente) e noite de sono pelo `applyChanges` do dominio; o treino direto no
   escritor em lote, porque o lote do agente ainda nao cria treino;
5. as atualizacoes `entity.touched`, pela porta `storeRunUpdates` (`domain-capability/store-run-updates.ts`).

Cancelar antes do passo 4 nao grava nada; depois dele a execucao ja terminou o que importa.
