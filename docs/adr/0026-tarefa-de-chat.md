---
status: substituída
date: 2026-11-28
---

# A conversa do assistente é uma tarefa de agente `chat`, e cada mensagem é um turno dela

> Substituída pela [ADR 0042](./0042-conversa-turnos-e-escolha-de-revisao-no-agents-db.md): a conversa é uma linha de `agent_conversations` e cada turno é uma execução `chat-turn` no `agents.db`; o tipo de tarefa `chat` não existe mais.

> Alterada pela [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md): a rota `local` (o Claude Code da máquina da pessoa) é
> uma conversa que a API só registra, relatada pelo desktop; quem executa deixa de ser sempre a API.

Altera o item 5 da [ADR 0013](./0013-ia-sem-tabelas-proprias-e-fila-unica.md) (a sessão deixa de ser a relação `follow_up`
para a conversa nova, que é uma tarefa `chat`) e o status final que não volta a abrir da
[ADR 0023](./0023-tarefa-de-agente-status-situacao-gavetas.md) (a tarefa `chat` é a exceção, item 4 abaixo).

## Contexto

Cada mensagem do chat virava uma tarefa de agente `request`, e a conversa era uma corrente dessas tarefas ligadas por
`follow_up` ([ADR 0013](./0013-ia-sem-tabelas-proprias-e-fila-unica.md), item 5). A conversa
só existia na tela: fechar o chat ou começar outra perdia o que estava à vista, e o "+" do Assistente ficava travado
enquanto um pedido rodava. A aplicação precisa levar várias conversas, os passos delas e os processos do Hermes ao mesmo
tempo. A spec é a issue 135; o esboço, `docs/prd/tarefa-de-chat.md`.

## Decisão

1. **Tipo novo `chat`** (`AgentRequestKind`). A conversa é uma tarefa de agente só, com situação (o fim do turno a grava:
   `reviewed` com "Pular revisão" ligada, que é o padrão, ou `to_review`; ver o item 15). O `request` fica para a edição por IA, a voz e o pedido de
   uma tarefa de agente. Como o SQLite não altera um CHECK, a migration `0001_tarefa_de_chat` reconstrói `tasks`.
2. **A mensagem é um turno.** `POST /api/requests` (rota por passos) sem `sessionId`, ou com um que não é uma conversa do
   usuário, cria a tarefa `chat` e o primeiro turno; com o id de uma conversa, acrescenta um turno e devolve o mesmo
   `requestId`. O turno é o `clientMessageId` (`turnId`) e vai em `data.turnId` da mensagem, dos pensamentos, do rastro,
   da resposta e da marca do fim; os passos continuam tarefas `step` ligadas à conversa, com `data.turnId`. Não há tabela
   nem coluna nova de turno.
3. **O fim do turno é uma entrada**: `result` com `data { type: "turn", turnId, status, route, model, dispatch?, errorCode?,
   failedSteps? }`. `model` é a escolha que valia no turno, `null` sem escolha: um modelo que a conversa ganhe depois (a
   passagem ao modo modelo) não reescreve quem respondeu antes. A marca antiga, sem o campo, vale o modelo da conversa. Um turno é aberto até ter essa entrada. O status, o erro, a rota e o despacho em `tasks.data` valem
   só para o turno em andamento e são limpos quando o seguinte começa; os dos turnos fechados vivem na marca.
4. **O status da tarefa é o do último turno que andou.** O fim do turno grava o status final e a situação como antes; se
   há outro turno esperando, ele começa na mesma transação (`startNextTurn`): a tarefa volta ao status inicial da rota
   dele (`preparing` na rota por passos, `queued` nas outras), sem situação nem fim. É a única volta que a tabela de
   transições não tem (`CHAT_REOPENABLE_AGENT_STATUSES`), e só a conversa a faz.
   **Desvio da spec.** A spec diz que uma mensagem nova põe a conversa de volta em `queued`, em todas as rotas. Aqui ela
   volta ao status inicial da rota (`preparing` na rota por passos, `queued` no Hermes e no modelo), o mesmo que o primeiro
   turno teve (`startStatusOf`). Na rota por passos o turno novo ainda não tem destino, e `preparing` é o status que a ADR 0023
   dá a esse momento (o agente de roteamento decide); `queued` diria que ele já foi roteado. Assim o status de cada turno
   é o de um pedido novo na mesma rota, e a lista e o chat leem uma regra só.
5. **Um turno por vez dentro da conversa, várias conversas em paralelo.** Os jobs que começam um turno (`request-dispatch`,
   `hermes-turn`, `model-turn`) levam `concurrency_key = <id da conversa>` e `dedupe_key = <turnId>`. Mas o turno da rota
   por passos continua depois do job (passos e finalização), então a chave sozinha não o serializa: a mensagem que chega
   com um turno aberto só grava a entrada, e o job dela entra na fila quando o turno anterior termina (ou é cancelado).
6. **Quem escreve em nome de um turno diz qual é** (`RequestOutcome.turnId`, `markStarting/markRunning/beginSteps/handTo*`
   com `turnId`): o worker de um turno cancelado, que acorda depois, não fecha nem mexe no turno seguinte.
7. **O registro do pedido é o do turno em andamento** (o mais antigo aberto, ou o último): `RequestStore.find`, `steps` e
   `entities` leem esse turno, e os workers não mudam de forma. `RequestStore.turns` devolve todos para a leitura.
8. **`GET /api/requests/:id` de uma conversa** espelha o último turno nos campos de sempre e traz `turns` (`RequestTurnDto`:
   mensagem, status, resposta, rastro, passos e entidades) e `turnId`. `POST /:id/cancel` cancela só o turno em andamento;
   os que esperam seguem.
   **Quem respondeu** vai em cada turno, em `answeredBy { provider, model?, hermes? }`, porque uma conversa pode ter vários
   provedores e modelos (o despacho passa um turno ao Hermes ou ao modo modelo). A API o deriva do que o turno gravou:
   no Hermes, que leva `hermes: true`, o modelo
   e o provedor do rastro (sem provedor, o OpenRouter, por onde ele roda). Como a execução do Hermes costuma terminar com o
   modelo vazio, o cliente lê em paralelo, com prazo de 3 s (se a execução acabar antes, a resposta espera a consulta até esse prazo), o modelo e o provedor configurados
   (`GET /api/model/options` do Hermes) e os grava no rastro; o que a execução disser vale mais. É o configurado quando ela
   começa, não uma confirmação: se o Hermes trocar de modelo no meio, o nome pode não ser o que respondeu. Sem resposta,
   sem modelo ou com um provedor que o app não sabe nomear, o turno fica só com o provedor. Turnos antigos não são
   preenchidos; no modo modelo, a escolha; na rota por passos, só quando houve passo, a escolha ou, sem ela, o modelo fixo
   do servidor, pelo OpenRouter (a ação da própria conversa é só do JEV e não tem `answeredBy`). As Informações do
   detalhe têm a linha "Modelos": a marca do provedor e o nome do modelo, com o símbolo do Hermes Agent antes dos dois
   no turno que o Hermes fez; cada combinação aparece uma vez. O turno sem o nome do
   modelo não entra (provedor não é modelo) e, sem nenhum, a linha some. O topo do chat não desenha mais a barra
   com o título: "Ver tarefa" é um botão com o ícone da aba Tarefas, na ponta esquerda, oposto ao "+", apagado até a API
   aceitar a primeira mensagem.
9. **O contexto vem dos turnos da tarefa** (`RequestStore.priorTurns`): o modo modelo recebe os turnos anteriores, o
   agente de escrita da rota por passos recebe "Conversa até aqui", e o Hermes usa o id da conversa como sessão. Um
   turno sem resposta de texto (o turno que só gravou registros) entra como "Registros: criou ...".
10. **Os pedidos antigos ficam como estão**: `request` ligados por `follow_up`, só de leitura. Uma mensagem que traz um
    deles como `sessionId` abre uma conversa nova, no projeto dele. O modelo escolhido, o projeto e a rota do primeiro turno
    valem para a conversa; mudar o projeto no meio é o ticket 130.
11. **A rota da conversa é a do primeiro turno** (ticket 124). `/hermes` e o modo modelo abrem uma tarefa `chat` como o
    assistente da agenda (`RequestOperations.startHermes/startModel` chamam `RequestStore.start` com `kind: "chat"`). A rota
    do primeiro turno (`steps`, `hermes` ou `model`) fica em `tasks.data.mode` e nunca muda; `data.route` anda com o turno
    (o despacho pode passar um turno do assistente ao Hermes sem a conversa deixar de ser a do assistente). Uma mensagem só
    continua uma conversa da mesma rota: a de outra rota abre uma conversa nova, que herda o projeto da sessão (o cliente
    guarda sempre o id que a API respondeu). No modo modelo, o provedor, o modelo e o esforço são os do primeiro turno
    (`data.model`). A sessão do Hermes é o id da conversa, em todo turno, também no do assistente que cai no Hermes.
12. **O cartão diz que a conversa é com o Hermes**: `TaskCardDto.hermes: true`, só numa tarefa `chat` com `data.mode ===
    "hermes"`. O `model` do cartão continua ausente nessas (o Hermes responde com o modelo dele); a lista do web desenha a
    marca do OpenRouter, por onde o Hermes roda, e o robô em contorno do botão do chat ao lado dela. O robô é só da lista:
    o detalhe mostra cada modelo com a marca do provedor (item 8).
13. **O título é misto: código na hora, modelo depois de um turno que deu certo** (ticket 129 e rodada 2). A conversa nasce com o
    título por código da primeira mensagem (`chatTitleOf`, em `domain/chat-title.ts`, função pura): sem o comando do começo
    (`/hermes`, `/model`), sem saudações e fórmulas de cortesia do começo ("oi", "por favor", "você pode", "me ajuda a",
    "eu queria"…, em qualquer combinação), sem a pontuação do fim, com a primeira letra maiúscula e cortado em ~40 caracteres
    numa fronteira de palavra, com "…". Se não sobra nada (a mensagem era só saudação), vale o começo da mensagem, como nos
    outros pedidos (`chatRequestTitleOf`). Só a tarefa `chat` usa isso; os outros pedidos seguem com `requestTitleOf`.
    Quando um turno fecha **com sucesso** (`closeRequest` com `completed`; turno que falhou ou foi interrompido não
    enfileira) e o nome da conversa ainda é o título por código da primeira mensagem, `closeRequest` enfileira o job `chat-title`
    (payload `{requestId, turnId, provisional}`, sem `taskId` e sem `concurrency_key`, `dedupe_key = <id da conversa>`): o
    primeiro turno que dá certo, não necessariamente o primeiro. Como todo turno de toda rota fecha por `closeRequest`, o
    título sai igual no Hermes, no modo modelo e na rota por passos. O `ChatTitleWorker` lê a primeira mensagem e a resposta
    daquele turno, chama o agente `chat-title` (o modelo dos agentes dos passos, rápido e sem raciocínio, não o que o usuário
    escolheu) e grava com `RequestStore.retitle`, que só troca se o nome ainda é o de código: o nome que a pessoa deu vale
    mais. Se o modelo falha, o título por código fica. Por quê: o nome aparece na lista no instante em que a conversa
    nasce, então tem de ser bom sem esperar pelo modelo (código, sem custo nem latência); e o modelo só trabalha quando há uma
    resposta de verdade para nomear, em vez de gastar uma chamada, e nomear às cegas, numa conversa que nem começou a dar certo.
14. **A conversa vai para um projeto só quando a pessoa pede** (ticket 130). Ela nasce em `diario` (ADR 0022) e ninguém a
    muda sozinho. O agente entende o pedido ("coloque esta conversa no projeto Casa") e chama a ferramenta
    `set_conversation_project` do MCP, que é `PUT /api/requests/:id/project {project}`: o servidor acha o projeto do
    usuário pelo id ou pelo nome (sem ligar para caixa, acento ou o prefixo "projeto") e grava `tasks.project_id` da
    tarefa `chat` (`RequestStore.setProject`). A resposta é `{moved, project | projects, message}`: um nome que não existe
    não muda nada (200, `moved: false`) e traz a lista dos que existem, para o agente dizer quais são. O agente sabe o id
    da conversa porque ele segue junto da mensagem (`conversationNote`): no contexto do modo modelo e no `input` do
    Hermes, fora do texto da pessoa. A lista e o detalhe já mostram o projeto da tarefa, então nenhuma tela muda.
    **A rota por passos faz isso sozinha** (rodada 2). O JEV de entrada ganhou duas perguntas de sim ou não, só numa
    conversa: `conversation_project` e `conversation_review`. Um único `yes` certo numa delas faz o `RequestDispatcher`
    agir na própria API, chamando os casos de uso que as duas ferramentas MCP chamam (`SetConversationProjectUseCase`,
    `SetConversationSkipReviewUseCase`, por `ConversationActionsFromUseCases`), sem passo, sem Hermes e sem MCP: o turno
    responde em texto (qual projeto ficou, ou que não achou e quais existem; ou que a conversa está para revisão) e
    fecha na hora. O nome do projeto sai da própria mensagem, comparado com o catálogo da pessoa (`projectSpokenIn`), porque
    o JEV só responde sim ou não. O porquê: a rota por passos não precisa do Hermes para agir sobre a própria conversa, e
    com o Hermes desligado o pedido não pode falhar. As rotas do Hermes e do modo modelo continuam pelas ferramentas
    (`conversationNote`). Um sim incerto, ou os dois `yes` ao mesmo tempo, cai no Hermes como antes.
15. **"Pular revisão" nasce ligada** (ticket 128). A opção é da conversa, `tasks.data.skipReview` (ausente vale ligada, então
    toda conversa anterior também vale). O fechamento do turno (`closeRequest`, e `cancel`) grava a situação por ela:
    `reviewed` na conversa com a opção ligada **cujo turno terminou bem (`completed`)**, `to_review` na desligada e em todo
    outro pedido (`onCloseSituation(status)` no SQL, `situationOnClose(kind, status, skipReview)` em memória). Um turno
    que falhou, foi interrompido ou cancelado fecha `to_review` mesmo com a opção ligada (rodada 2): uma falha nunca some da
    vista por causa do "Pular revisão", e a conversa fica em Para agora até a pessoa olhar. `PUT /api/requests/:id/skip-review {skipReview}`
    (`RequestStore.setSkipReview`) liga e desliga: desligar com a conversa num status final põe `to_review` na mesma
    gravação; com um turno em andamento só a opção muda, e o fim do turno grava a situação (o check do banco só deixa
    situação em status final). Ligar só liga a opção, sem mexer na situação. `RequestDto.skipReview` (só na `chat`) leva a
    opção às telas. A ferramenta `send_conversation_to_review` do MCP chama a mesma rota com `skipReview: false` quando a
    pessoa pede no chat ("manda esta conversa para revisão"); o `conversationNote` e o prompt do modo modelo seguem o molde
    do projeto (item 14). Na rota por passos o pedido é atendido pela própria API (pergunta `conversation_review` do JEV,
    item 14): a opção é desligada antes de o turno fechar, então o próprio turno fecha `to_review`.
16. **Revisada e Guardada: a escolha da conversa tem três estados** (rodada 3, canvas "Dois ícones sob a resposta"). A chave
    "Pular revisão" saiu das Informações do detalhe e virou dois ícones, sem texto, embaixo da última resposta do chat do
    Assistente (à direita, alvo de 44 px; o glifo de Revisada e o marcador de Guardada de `TaskSituationGlyph`; ligado em
    `brand-accent`, desligado em `faint`, `aria-pressed` em cada um). Só aparecem numa conversa que já é tarefa `chat`, com o
    turno fechado. A escolha é uma de três que se excluem: Revisada (o padrão: o turno concluído fecha `reviewed`, o que
    falhou fecha `to_review`), Guardada (todo turno fecha `bookmarked`, até o que falhou ou foi interrompido: guardada
    continua guardada) ou os dois desligados (todo turno fecha `to_review`). Ligar um desliga o outro; tocar no ligado
    desliga os dois. **Onde mora:** duas flags em `tasks.data`, `skipReview` (a de antes, ausente vale ligada) e `bookmarked`
    (ausente vale desligada); `reviewFlagsOf`/`reviewChoiceOf` (`domain/agent-status.ts`) convertem entre a escolha
    (`ReviewChoice`, os mesmos três valores de `Situation`) e as flags, e quem grava uma escolha grava as duas (Guardada ligada
    vence se um registro trouxer as duas). **A regra de fechamento** continua em dois lugares que o teste
    `agent-status-sql.integration.test.ts` prova concordando em todas as combinações das flags: `situationOnClose(kind, status,
    skipReview, bookmarked)` em TS e `onCloseSituation(status)` em SQL. **A rota** é a mesma, `PUT /api/requests/:id/skip-review`,
    agora com `{ choice: "reviewed" | "bookmarked" | "to_review" }` ou, como antes, `{ skipReview }` (um dos dois, nunca os
    dois; `false` é `to_review`, `true` é `reviewed`, então a ferramenta MCP `send_conversation_to_review` e a ação da rota
    por passos seguem como estavam). Responde `{ skipReview, bookmarked, choice, situation?, message }`. Com a conversa num
    status final a situação vira a escolha na mesma gravação (`RequestStore.setReviewChoice`, que substituiu `setSkipReview`);
    com um turno em andamento só a escolha muda e o fim do turno grava a situação. `RequestDto` ganha `bookmarked` (só na
    `chat`). **O controle do topo do detalhe** (`PUT /api/tasks/:id/situation`) numa conversa também regrava as duas flags
    (`SqliteTaskRepository.setSituation`), para o chat e o detalhe nunca discordarem. O detalhe continua mostrando a situação
    no topo. Web: `lib/agent-chat` (`review-choice.ts`, `toggleReview` do `useAgentChat`) e `ReviewMarks` em
    `agent-chat-panel.tsx`; Android: `ChatUiState.review`, `ChatViewModel.toggleReview` e `ui/chat/ReviewMarks.kt`. Os ícones
    mudam antes da gravação e voltam se ela falhar.

## Consequências

- Os pedidos antigos (`request` do Hermes e do modelo ligados por `follow_up`) ficam como estão, só de leitura.
- Um chat do web ou do Android que mistura os modos (`/hermes`, depois `/app`) fica com uma conversa por rota, e cada uma é
  uma linha na lista.
- O chat do web e do Android seguem o turno como antes: a resposta é o mesmo id, e o topo espelha o último turno.
- O `request` que a lista de pedidos devolve para uma conversa é o turno em andamento, sem `turns`.
