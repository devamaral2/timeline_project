---
status: accepted
date: 2026-12-12
supersedes: [0026]
---

# A conversa, os turnos e a escolha de revisão moram no `agents.db`

Substitui a [ADR 0026](./0026-tarefa-de-chat.md) (a conversa como tarefa de agente `chat`, e cada mensagem como turno
dela) e, na [ADR 0023](./0023-tarefa-de-agente-status-situacao-gavetas.md), os status de agente, a situação como campo da
tarefa e as gavetas da lista e de execução que contavam tarefas de agente. As notas sobre as ADRs 0021, 0031, 0032 e 0036 estão na [ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md) e a da 0033, na [ADR 0044](./0044-o-hermes-sai-do-repositorio.md). Segue a [ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md).

> **Nota (ADR 0045).** O item 5 (a escolha de revisão) mudou de lugar: a decisão não é mais `meta` da conversa nem da execução,
> é a **situação da thread** (`agent_threads`), e a tela Execuções lista threads em grupos. As duas rotas `PUT` deste item
> seguem, apontadas para a thread, com o mesmo corpo. Os demais itens valem como estão.

## Contexto

A conversa do assistente era uma tarefa `chat` em `app.db`, com os turnos como entradas (ADR 0026) e a revisão (a situação
da ADR 0023) como campo da tarefa. Para a lista de tarefas, a agenda e as gavetas, uma conversa era uma tarefa de agente
como as outras. Com as execuções no `agents.db`, essa tarefa seria uma cópia do que a execução já diz, e as tarefas de
agente deixam de existir como entidade (tarefa é só de pessoa).

## Decisão

1. **A conversa é uma linha de `agent_conversations`** (`agents.db`): `id`, `user_id`, `kind` (`chat` ou `local`), `title`,
   `project_id`, `external_key`, `meta` (json) e as datas. O id da conversa é o que os clientes sempre chamaram de
   `requestId` e de `sessionId` (a continuação manda de volta o que recebeu). Não há cópia no `app.db`.
2. **Uma mensagem é um turno, e um turno é uma execução** `chat-turn` (payload `{ text, route, context?, model? }`), com
   `conversation_id`, `concurrency_key = id da conversa` e `dedupe_key = turnId` (o `clientMessageId` da mensagem, ou um id
   gerado). A conversa nova também tem o `clientMessageId` como `external_key`, então reenviar a primeira mensagem devolve
   a mesma conversa. **Um turno anda por vez por conversa e conversas diferentes andam juntas** (a regra de `concurrency_key`
   do store); uma mensagem enviada com um turno aberto é aceita (202) e espera a vez.
3. **O transcrito do turno são as atualizações dele** (`message`, `tool.*`, `step.*`, `usage`...). A conversa anterior volta ao
   modelo como o texto final dos turnos anteriores (`result.text`); a regra "só o texto, últimas 20 trocas" da ADR 0019 segue.
   Quem muda de rota muda de conversa: a rota (`steps` ou `model`) e o modelo do primeiro turno valem para a conversa inteira
   (`meta.model`, o primeiro turno vence), como na ADR 0026. (Desde a spec #434, #479, só a rota vale assim: o modelo pode ser trocado numa conversa e vale dali em diante, sem mudar o padrão da pessoa.)
4. **O status é o do turno, a fase diz o resto.** A conversa tem o status do último turno (cinco status e uma fase, ADR 0040);
   a leitura de compatibilidade (`GET /api/requests/:id`) devolve o `RequestDto` com `turns`, `steps`, `entities`, `trace`,
   `answeredBy`, `progress` e `model` montados das atualizações, e o `id` é o da conversa. Pedir o turno pelo id da execução
   devolve a conversa inteira; cancelar pelo id de um turno cancela aquele turno e, pelo da conversa, o mais antigo aberto.
5. **A escolha de revisão é metadado da conversa** (`meta`): `skipReview` (nasce ligada), `bookmarked` e `situation`
   (`to_review`, `reviewed`, `bookmarked`). As três opções e a regra dos dois ícones sob a resposta (a ADR 0026, itens 15 e
   16) seguem, só mudam de lugar: `PUT /api/requests/:id/skip-review`, ou, numa execução solta, `PUT
   /api/agent-runs/:id/situation` (o último vence; só uma execução terminada tem situação, uma em `queued` ou `running` é 409).
   Um turno novo limpa a situação. O que terminou "Para revisar" continua nas gavetas de revisão, agora as da tela
   **Execuções** (`/{userId}/execucoes`: Para revisão, Para depois, Revisadas).
6. **O projeto da conversa** é o `project_id` dela (item 14 da ADR 0026): nasce em `diario`, e só muda quando a pessoa pede, por
   `PUT /api/requests/:id/project` ou pela capability `conversation-actions` do agente, que tem as ferramentas
   `set_conversation_project` (por nome ou id, entre os projetos da pessoa; nunca cria um) e `send_conversation_to_review`.
   Um `projectId` no corpo de uma continuação vence o da conversa. Não há atualização para essas duas mudanças: elas escrevem
   a conversa.
7. **O título é misto**, como na ADR 0026: a conversa nasce sem título e o worker o nomeia (uma atualização `title`, mais a
   linha da conversa) no primeiro turno, em paralelo ao roteamento, com o modelo padrão do ambiente, se a pessoa não deu outro.
8. **A gaveta de execução e a lista de tarefas leem conversas dos pedidos.** O que a ADR 0023 chamava de gaveta de execução (o
   que os agentes estão fazendo agora) é a lista de turnos abertos de `GET /api/requests` (teto de 50 no servidor), e cada
   linha abre o chat com a conversa carregada (antes, `/conversas/<id>`; a rota saiu em 2026-12-13, ADR 0045). A lista de **Tarefas** no modo Agentes mostra só conversas de `GET /api/requests`; nos modos
   Todas e Pessoa, só tarefas de pessoa (`actor=human`).
9. **Os pedidos antigos e as tarefas de agente do `app.db` não são lidos.** A migration 0020 do `app.db` (S33) apaga as
   linhas de agente (`tasks` de `actor='agent'`, `task_entries`, `jobs`, a tabela do chat local): o dono autorizou, não há
   dado de produção a guardar. Os ids antigos respondem 404.

## Alternativas rejeitadas

- **A conversa como linha de `tasks` com o `chat`, e só o corpo da execução no `agents.db`.** Mantinha o `actor` agente, os onze
  status, a situação e as três telas de agente no domínio, e duplicava o título e o projeto nos dois bancos.
- **Uma execução por conversa, com as mensagens como atualizações.** Faria a conversa viver o tempo que a pessoa a usa, com o
  lease e o job de uma execução longa e um cancelamento que não distinguiria a mensagem. Uma execução por turno dá retomada,
  cancelamento, custo e erro por mensagem, com a ordem da fila de conversa.
- **Guardar a situação na tarefa criada pela conversa.** A situação é a decisão da pessoa sobre o resultado de uma execução;
  numa conversa, é sobre a conversa.

## Consequências

- Os clientes (web, Android, desktop, MCP) continuam a ler a conversa por `/api/requests*`; o que mudou é de onde vêm os dados
  e que os pedidos e a conversa deixaram de ser tarefas.
- **A tela do assistente** (`/{userId}/assistente`) ainda cria execuções `general-agent` soltas e guarda o fio no navegador
  (`braid.assistant-thread.v1`); ela não cria conversas nem tem memória entre os turnos. Mover o assistente para
  `chat-turn` com conversa é uma decisão aberta.
- Uma conversa que só existe no `agents.db` não aparece em `GET /api/tasks`; a conversa se abre pela thread, no chat (a tela
  de detalhe `/conversas/<id>`, que lia só `GET /api/requests/:id`, saiu em 2026-12-13).
- Sem `agents.db`, as rotas de criação respondem 503.
