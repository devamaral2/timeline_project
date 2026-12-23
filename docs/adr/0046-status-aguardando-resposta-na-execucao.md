---
status: accepted
date: 2026-12-13
---

# Aguardando resposta é um status da execução

> Emendada pela [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md): o item 8 (só o agente do chat pergunta)
> passa a valer também para o Roteador.

Emenda a [ADR 0045](./0045-execucoes-como-threads-com-projeto-obrigatorio.md), item 1 (o status que a thread mostra é o da
última execução) e item 5 (a tradução para os clientes publicados). Segue a
[ADR 0039](./0039-dois-bancos-e-dois-processos.md): o status vive no `agents.db` e a API só importa `@repo/agents/store`.
Parte da spec #364 (threads), ticket #365; quem faz o agente parar numa pergunta é o ticket #366.

## Contexto

A thread sempre esteve numa de duas situações aos olhos da pessoa: o agente trabalha, ou terminou. Falta uma terceira, comum
no chat: o agente parou **numa pergunta** e só continua quando a pessoa responder. Hoje isso aparece como "Concluída" com a
fase `waiting`, que o `status-map` já lê como "o agente perguntou" (`waiting` na API de pedidos), mas que a lista de threads
conta como terminada: a thread não aparece em Em andamento e nada diz à pessoa que a vez é dela.

A pessoa pediu um status próprio, com nome e ícone próprios, que apareça na lista, no detalhe da thread e no da execução.

## Decisão

1. **`awaiting_user` é um status da execução**, ao lado de `queued`, `running`, `succeeded`, `failed` e `cancelled`: seis
   valores (a spec diz "oitavo" por engano de contagem; não há mais status do que esses seis). Mostra-se **Aguardando
   resposta** (nome curto: a linha da lista, a faixa Em andamento, a linha acima do título) e **Aguardando resposta do
   usuário** (nome longo: a linha Status das Informações), com as três bolinhas e o tom âmbar (`--warning`). **Não é
   "Esperando"** (o status `waiting` das tarefas de agente, que ganhou o mesmo ícone por semelhança) **nem "Aguardando
   revisão"** (a situação da thread, decisão da pessoa, que segue independente: uma thread pode estar em Aguardando revisão e
   com a última execução aguardando resposta).
2. **Quem põe e quem tira.** Quem põe é o agente, pela ferramenta de perguntar ao usuário (#366), e a execução fica
   `awaiting_user` sem `finished_at`. Quem tira é a pessoa: a mensagem seguinte abre **uma execução nova** na mesma thread
   (o status da thread é o da última, então ela volta a `queued`/`running` sozinha, sem escrita). Esta ADR garante que o
   `settleRun` fecha uma execução `awaiting_user` e que `update` a move de e para `queued`/`running`; a ferramenta e o que
   acontece com a execução antiga estão no item 8.
3. **Regra de vida.** `awaiting_user` não é terminal (`finished_at` nulo, não entra em `isFinishedAgentRun`) e **não é aberta
   para o worker** (`isOpenAgentRun` = só `queued` e `running`). Daí: o worker não a dirige; não se cancela como se cancela
   uma que anda (`POST /api/agent-runs/:id/cancel` responde 409 e `jobs.requestCancel` não a acha); o stream SSE a trata como
   assentada e fecha; a releitura automática de 3 s das telas **não** anda por causa dela; e a varredura (`listIdle`) a ignora,
   então uma pergunta esperando a pessoa não vira "interrompida" por silêncio. A decisão da thread (a situação) a aceita, já
   que `awaiting_user` não é "ainda andando" para a regra da ADR 0045.
4. **Três perguntas, três funções** (`@repo/contracts`): `isFinishedAgentRun` (terminada), `isOpenAgentRun` (o worker a
   dirige: cancelar, reler, varrer) e `isActiveAgentRun` (aberta **ou** aguardando resposta: a faixa Em andamento). O web a
   usa como `isThreadActive`; `isThreadRunning` (releitura) segue só para a aberta, e isso está em teste. Toda leitura de
   "ainda anda" que era `!isFinishedAgentRun` virou `isOpenAgentRun` (o auditar foi feito arquivo a arquivo, no web e na API).
5. **Migration 0003 do `agents.db`** refaz `agent_runs` (o `CHECK` do status não se altera): cria a tabela nova com
   `awaiting_user` no `CHECK`, copia as linhas, apaga a antiga, renomeia e recria os 6 índices e os 2 gatilhos. As chaves
   estrangeiras ficam desligadas no runner e o `foreign_key_check` roda antes do commit. **Os jobs seguem com cinco
   status**: só a execução ganha `awaiting_user` (o `JOB_STATUSES` virou uma lista própria, separada da das execuções).
6. **Compatibilidade com os clientes publicados.** O Android e o desktop que já existem leem a execução com cinco status e
   quebrariam (ou leriam "concluída") um valor novo. A API **traduz por padrão**, e o cliente novo diz que entende:
   - `GET /api/agent-runs`, `GET /api/agent-runs/:id` e `PUT /api/agent-runs/:id/situation`: `awaiting_user` sai como
     `succeeded` com a fase `waiting` (a fase que a execução já tinha, ou `waiting`), **a não ser que** o pedido traga
     `?acceptStatus=awaiting_user`. O web e o Android novos mandam esse parâmetro (não há outro sinal de versão de cliente na
     API, no web nem no Android);
   - `GET /api/requests*` (a API de pedidos): `awaiting_user` é `waiting`, o status que ela já tinha para "o agente perguntou";
   - `GET /api/threads*` serve sempre o valor real: as rotas da thread são novas (ADR 0045), nenhum cliente publicado as lê;
   - `agents-store-scheduled-tasks` lê `awaiting_user` como `running` (defensivo: uma execução agendada não pergunta).
   A tradução sai quando os clientes antigos saírem de uso; o passo a passo de conferir está em `docs/runbook/agent-runs.md`.
7. **Paridade.** O web tem uma função pura, `runStatusView(status, phase)` (nome curto, longo, desenho do ícone e tom), usada
   pela lista, pelas duas telas de detalhe (linha **Status** nas Informações, que antes não existia) e pelo ícone. O Android
   copia a tabela em `AgentRunStatus` (`label`, `longLabel`, `icon`, `tone`, `active`, `ongoing`) e a confere contra a saída do
   web por fixtures (`agent-runs-status-model`, `threads-status-model`), nas duas pontas.
8. **A pergunta do agente e a resposta da pessoa (#366).**
   - **Quem põe: a ferramenta `ask_user`** (`apps/worker/src/agents/chat-turn/ask-user/`), só do agente do **chat**: entra em
     `chatCapabilities`, ao lado das ações da conversa, para o agente geral, a escrita e o modo modelo do pi, e só quando a
     execução tem conversa (é a mensagem seguinte da conversa que responde). A execução agendada, a edição por IA e os outros
     tipos nunca a montam (invariante em `scheduled-run.integration.test.ts`); o `claude_code` não a tem ainda (ele usa o MCP,
     S30). Não se adivinha pelo texto: sem a chamada, uma resposta com "?" continua `succeeded`.
   - **Como encerra o turno.** A ferramenta guarda `{ question, toolCallId }` em `agent_runs.meta.askUser` (uma pergunta por
     turno: a primeira vale; a mesma chamada repetida na retomada não muda nada) e devolve `terminate`, o aviso do pi para o
     laço parar depois do lote. O `runAgent` ganhou `finalAnswer`: ao fim do laco, sem falha nem cancelamento, o texto devolvido
     vira a **última fala do agente** (uma mensagem do assistente, sem custo próprio, no log e na transcrição). Assim a pergunta
     é a resposta do turno (`result.text`, o que o histórico da conversa e a leitura mostram) e não só o argumento de uma
     chamada. O `chat-turn` ligou o `finalAnswer` no `ctx.runAgent`, então vale para qualquer destino que monte um agente.
   - **Como o status chega ao banco.** O handler devolve `awaitingUser(outcome)` (`@repo/agents`); o `AgentWorker` fecha o job
     como `succeeded` e a execução como `awaiting_user` (`JobOutcome.awaitingUser`), com `finished_at` nulo e `run.finished` no
     log com `status: "awaiting_user"` (é por ele que o web fecha o stream). A fase não muda. A **situação da thread não
     muda** por causa do status.
   - **A execução antiga, quando a pessoa responde (decisão):** **passa a `succeeded`**, não fica `awaiting_user` no histórico.
     O `enqueueTurn`, na mesma transação que cria a execução seguinte (e só se ela foi criada: repetir o `turnId` não conta),
     fecha as `awaiting_user` da conversa com `finished_at` = o instante em que ela parou de trabalhar (o `updated_at`), não o
     da resposta. Razões: a pergunta foi respondida, então "Aguardando resposta" ficaria mentindo em cada execução antiga da
     lista de execuções do detalhe; o histórico da conversa (`ctx.history`) só lê `succeeded` e precisa da pergunta e da
     resposta do turno; e a duração mostrada é a do trabalho do agente, não a do tempo que a pessoa levou para responder.
     O log dela não ganha um segundo `run.finished`: o que vale é a coluna.
   - **Sem prazo.** Se a pessoa nunca responde, a execução fica `awaiting_user` (nada a fecha, como já dito na regra de vida).

## Alternativas rejeitadas

- **Manter "Concluída" com a fase `waiting`.** É o que existe, e é por isso que a thread parecia terminada: a fase não entra
  em `isFinishedAgentRun`, em `isThreadRunning` nem na faixa Em andamento sem uma exceção em cada lugar.
- **Um status na thread, não na execução.** Duas fontes para o mesmo fato; a ADR 0045 já decidiu que o status da thread é o
  da última execução, lido.
- **Detectar o cliente antigo por versão ou `User-Agent`.** Nada no sistema a envia; um parâmetro explícito é o que dá para
  testar e o que o cliente novo escolhe mandar.
- **Alterar o `CHECK` no lugar.** O SQLite não altera um `CHECK`; refazer a tabela é o caminho, e a migration é imutável
  depois de mesclada, então fica uma só.
- **Deixar a execução antiga `awaiting_user` no histórico.** Cada pergunta respondida seguiria "aguardando" para sempre, e o
  histórico da conversa (só `succeeded`) perderia a troca.
- **Adivinhar a pergunta pelo texto** (termina em "?"). Confunde pergunta retórica com parada de verdade; a ferramenta é a
  intenção do agente, explícita.
- **Reusar `waiting` das tarefas de agente.** É outro conceito (a tarefa que espera um horário ou uma dependência) e outro
  nome ("Esperando"); só o desenho do ícone é o mesmo.

## Consequências

- Um cliente publicado que não manda `acceptStatus` continua vendo "concluída, fase waiting": a thread aguardando resposta
  parece terminada para ele, como era. Só o cliente novo mostra o status.
- Quem escrever uma nova checagem de "ainda anda" precisa escolher entre `isOpenAgentRun` e `isActiveAgentRun`; usar
  `!isFinishedAgentRun` para isso está errado (incluiria `awaiting_user` na releitura e no cancelamento).
- A execução parada numa pergunta fica aberta no banco enquanto a pessoa não responde. Se ela nunca responder, nada a fecha
  (a varredura a ignora de propósito); não há prazo (decisão do #366, item 8).
- Qualquer coluna ou índice novo de `agent_runs` agora parte da tabela refeita pela 0003.
