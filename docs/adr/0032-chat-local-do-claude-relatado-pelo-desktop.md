---
status: accepted
date: 2026-12-07
---

# Chat local: a conversa com o Claude Code da máquina é uma tarefa de chat de rota `local`, relatada pelo desktop

> Nota ([ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md)): a conversa de rota `local` é uma conversa `local` do `agents.db` e cada turno, uma execução `local-chat-turn`; a varredura de cinco minutos é do worker (`reported-runs/local-chat`) e saiu da API.

> Emendada pela [ADR 0107](./0107-o-modelo-do-computador-e-um-provedor-do-agente.md): `local-model`, `machineId` e `localMachine` saíram do relato; as conversas antigas só se leem.

> Emendada pela [ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md): o relato do `local-model` exige `machineId` (a máquina que tem o histórico) e a leitura traz `localMachine` e, só
> com o turno aberto, `draft` (o texto parcial); o web pode pedir o turno e cancelá-lo pelo computador.

> Emendada pela [ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md): a pessoa liga um projeto a uma pasta também pelo web e pelo Android. O caminho
> relativo à pasta pessoal passa pela API, sem ser gravado.

> Emendada pela [ADR 0037](./0037-claude-code-da-assinatura-no-modo-modelo.md): em desenvolvimento, na máquina do dono, a
> API executa o `claude` para o provedor `claude_code` do modo modelo. As conversas de rota `local` não mudam.

> Emendada pela spec #501 (#525): a conversa não é só com o Claude. O relato diz qual programa da máquina respondeu (`program`,
> obrigatório: `claude`, `opencode`, `codex` ou `local-model`; sem ele o corpo é recusado, e há um formato só), e a identidade da
> conversa é **pessoa, programa e sessão**: no `agents.db`, `external_key` é `programa:sessão` na conversa e `programa:turno` na
> execução (as linhas que já existiam são do Claude, migration `0018_programa_da_conversa_local`). No `local-model` cada turno traz
> `model`. Quem respondeu sai do programa e do modelo relatados (`claude`: Anthropic; `codex`: OpenAI; `opencode`: o provedor do
> `provedor/modelo`; `local-model`: a máquina), e a leitura traz `local: { program, model? }`: o nome na tela é "Claude (local)",
> "OpenCode (local)", "Codex (local)" ou o nome do modelo. Os itens 1, 2, 6 e 12 mudam nesses pontos.

> Emendada pela [ADR 0089](./0089-opencode-da-maquina-pelo-acp-e-permissao-que-o-app-nunca-concede.md) (spec #501, #528): o desktop
> conversa com o OpenCode da máquina por uma interface comum de cliente (o Claude fica atrás dela, sem mudança). A pessoa escolhe o
> programa ao abrir a conversa e cada projeto lembra o último; o relato leva o `program` verdadeiro e, no OpenCode, o modelo como
> `provedor/modelo`, com o id de sessão que o próprio programa deu (o desktop só relata depois de recebê-lo). A fila de relato do
> desktop é por conta, programa e sessão. O app nunca aprova uma permissão sozinho: se não consegue fazer o programa perguntar, a
> conversa não abre. O contrato da API não mudou.

> Emendada pela [ADR 0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md) (spec #524, #530): o
> `program` `local-model` é a conversa com um modelo que roda no computador (`llama-server`), sem pasta, sem ferramenta e sem
> arquivo; o relato leva o nome do modelo em todo turno e o histórico fica guardado no computador. O contrato da API não mudou.

Spec #282, entregue em fatias (#283 a #288); este ADR nasce com a fatia da API (#284). Altera a
[ADR 0026](./0026-tarefa-de-chat.md) (a rota `local` entra, e quem executa a conversa deixa de ser sempre a API) e continua
a [ADR 0023](./0023-tarefa-de-agente-status-situacao-gavetas.md) (o status no card de agente e a gaveta Contínuas no desktop;
a regra de que a tarefa em andamento mora só na gaveta de execução não muda). O relato imita o do deploy
([ADR 0031](./0031-tarefa-de-deploy-relatada-pelo-pipeline.md)).

## Contexto

No Candeia, a conversa com o Claude Code da máquina da pessoa não é registrada no sistema: o catálogo da aba "Claude" só lê as
sessões em disco, e o Claude que o app oferece pelo modo modelo roda na VPS, que não pode editar a aplicação desta máquina. A
pessoa quer o chat com o `claude` local como uma tarefa de chat qualquer: na lista, com status e situação, nos três clientes.

## Decisão

1. **Chat local é uma tarefa `chat` de rota `local`.** Não há tipo novo de tarefa nem migration de CHECK: a conversa é a tarefa
   `chat` da ADR 0026, com `data.mode = "local"` (a rota do primeiro turno, fixa) e `data.route = "local"`. `RequestRoute` e
   `AgentTraceDto.route` ganham `local`; o cartão de tarefa ganha `local?: true`, ao lado de `hermes`, e `RequestDto` ganha
   `localSessionId`. Uma mensagem das outras rotas com o id de uma conversa local abre outra conversa (a regra de "uma conversa,
   uma rota" da ADR 0026, item 11). O motor é o `claude` da máquina (uma **Sessão do Claude Code** por conversa); a API nunca o executa.
2. **O desktop relata, a API só registra.** `PUT /api/requests/local/:sessionId`, autenticado pela **sessão do usuário** que já
   está no app (`gateway-session`, sem chave de dispositivo nova). A identidade da conversa é o id da sessão do Claude Code
   (`^[A-Za-z0-9._:-]{1,128}$`) e vale **por usuário**: a mesma sessão de outro usuário é outra tarefa. A tabela
   `local_chats (user_id, session_id, task_id, updated_at)` (migration `0014_chat_local`) liga a identidade à tarefa; o id da
   sessão também fica em `tasks.data.sessionId`, e `RequestDto.localSessionId` o devolve para o desktop de origem retomar a
   sessão. O caminho fica sob `/api/requests` para herdar a política do gateway (agente/atualizar).
3. **O corpo é um upsert por turno.** `{ projectId?, title?, turns: [...] }` com 1 a 8 turnos. Cada turno: `id` (escolhido pelo
   desktop, é a chave do upsert), `message`, `status`, e opcionais `answer`, `trace` (`[{tool, summary?}]`), `model`, `effort`,
   `usage` (`inputTokens`, `outputTokens`, `costUsd`), `startedAt`, `finishedAt`. A **primeira chamada** cria a tarefa no
   `projectId` (obrigatório nela, 400 sem ele; de outro usuário, 404 como nas demais rotas) com o título por código da
   primeira mensagem (`chatRequestTitleOf`); as seguintes acrescentam turnos. `projectId` depois da criação é ignorado (mudar
   o projeto da conversa continua sendo a operação da ADR 0026, item 14). `title` (o curto que o desktop gerar) só troca o nome
   enquanto ele ainda é o título por código, como o `chat-title` do modelo: o nome que a pessoa deu vale mais. A resposta é
   `{ taskId, created, turns: [{ id, status }] }`, com o status que a **API** guarda de cada turno do corpo (o desktop o lê
   para saber que um turno foi fechado do lado de cá). Reenviar o mesmo corpo é seguro e não duplica turnos; um turno que não
   vem no corpo nunca é apagado. Enquanto o turno está **aberto**, a `message` nova substitui a guardada (o Claude Code junta
   num só turno as mensagens que esperavam na fila, e o desktop relata o texto inteiro); o título por código acompanha a
   primeira mensagem. A do turno fechado não muda. O desktop só manda `title` quando a pessoa deu um nome à sessão.
4. **Status: a tabela da ADR 0023, com um acréscimo local.** O turno aberto só anda pela tabela de transições, e o fechado
   nunca reabre: o relato atrasado (a repetição depois de falha de rede) de um turno final responde **200** com o status
   guardado e não muda nada (não é 410 como no deploy: a conversa continua legítima, o desktop não pode parar de relatá-la). Do
   estado aberto vale ainda o que a tabela não tem e uma máquina distante precisa (`canReportLocalTurn`): o Esc num turno
   `preparing` ou `waiting` (`cancelled`), o processo que morre em qualquer momento (`interrupted`) e o turno que andou duas
   etapas entre dois relatos (`preparing` direto a `waiting` ou a um final). Um turno aberto nunca volta a `preparing`. Os
   status relatados são `preparing`, `running`, `waiting`, `completed`, `failed`, `cancelled` e `interrupted`. A tabela
   `TRANSITIONS` não muda (os outros tipos seguem como estavam).
5. **Um turno aberto por conversa.** Um turno novo (id desconhecido) com outro ainda aberto fecha o anterior como
   `interrupted` (o desktop só abre um por vez, então o anterior morreu sem relatar o fim) e reabre a conversa que tinha
   terminado (o status da tarefa volta a ser o do último turno, sem situação nem fim, como na ADR 0026, item 4). Um turno
   novo que já chega final cria o turno e o fecha de uma vez.
6. **O fim do turno grava as mesmas entradas dos outros turnos**: a mensagem da pessoa (aberta ao nascer o turno), e, só no
   fim, os pensamentos do rastro (`thought` com `data.trace`: ferramenta e resumo curto, nunca a saída inteira), o cabeçalho
   `trace` com `route: "local"` e os campos (Modelo, Esforço, Tokens de entrada, Tokens de saída, Custo (USD)), a resposta de
   texto e a marca `result` `{type: "turn", status, route: "local", model: null}` (`errorCode: "cancelled"` no Esc). Fora a
   mensagem do turno aberto (item 3), as entradas nunca mudam, então o texto e o rastro só entram no fim. Por isso `GET /api/requests/:id` devolve os turnos locais sem
   leitor próprio: `answeredBy` é `{provider: "anthropic", model}` (o modelo do campo "Modelo" do rastro) e os passos saem do
   rastro, como no Hermes. A situação do fim é a da ADR 0026 (Revisada com "Pular revisão" ligada e o turno concluído, Para
   revisar nos demais fins, Guardada se a conversa está guardada).
7. **Sem job, worker nem fila.** A rota não enfileira nada, nem o título pelo modelo (o `closeRequest` e o `startNextTurn` dos
   outros turnos não são usados: o título curto vem do desktop). Teste: nenhum job nasce.
8. **Turno aberto sem sinal de vida vira `interrupted`.** Todo relato (até o idêntico) renova `local_chats.updated_at`, o
   sinal de vida. O desktop manda o estado do turno aberto a cada ~1 minuto. Sem relato por 5 minutos
   (`LOCAL_CHAT_STALE_AFTER_MS`), a varredura da API (`SweepLocalChatsUseCase`, a cada minuto, a primeira um intervalo depois
   de a API subir, pelo `LifecycleSweeper` que também serve a do deploy) fecha o turno aberto como `interrupted`, com o fim
   no instante do último relato, e a conversa vai para Para revisar. O relato tardio desse turno responde 200 com `interrupted`
   (item 4); um turno novo reabre a conversa.
9. **Cancelar pela API não se aplica.** `POST /api/requests/:id/cancel` numa conversa local responde **409**, como o do
   alimento: só o desktop cancela (Esc), relatando `cancelled`.
10. **Redação no servidor.** O desktop redige antes de enviar, mas a API não pode depender do cliente: `redactSecrets` troca por
    `***` a chave de dispositivo `bdk_...`, `Bearer <token>`, blocos de chave privada PEM, tokens do 1Password (`ops_...`), chaves
    `sk-...` (OpenAI, Anthropic, OpenRouter), GitHub (`ghp_...`, `github_pat_...`), Slack, AWS (`AKIA...`), Google (`AIza...`), JWT e o
    valor de `NOME_DO_SEGREDO=valor` ou `nome: valor` quando o nome contém `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD` ou
    `SENHA`. O desktop aplica as mesmas regras antes de cortar, guardar ou enviar um texto (os casos comuns aos dois estão em
    `packages/contracts/src/tasks/local-chat-redaction.vectors.json`). Age só no texto livre
    (mensagem, resposta, ferramenta e resumo do rastro, título), nunca em status, ids, modelo e esforço. É a redação do deploy
    (ADR 0031, item 19) mais os formatos comuns; **não cobre um segredo sem formato** que uma ferramenta tenha lido e a
    resposta repita.
11. **Tetos.** Acima deles o corpo é recusado (400): 8 turnos por relato, mensagem de 20 mil caracteres, resposta de 60 mil, 200
    itens de rastro, ferramenta de 100 e resumo de 500 caracteres, título de 120, modelo de 200 e esforço de 32 (`LOCAL_CHAT_LIMITS`,
    nos contratos). O gateway do auth tem teto de corpo próprio para a rota (512 KiB, `LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES`,
    rota própria antes do proxy geral, autenticada pela sessão; o resto de `/api/requests` segue em 32 KiB). O corpo grande é
    recusado lá (413), antes de a API ler; a API não fixa teto próprio além do global.
12. **Leitura nos três clientes.** O cartão de tarefa traz `local: true` e `GET /api/requests/:id` traz `route: "local"`,
    `localSessionId` e os turnos no formato de sempre. O campo de mensagem da conversa local fica desligado no web e no
    Android (ticket #287); só o desktop de origem continua a conversa, reabrindo a mesma sessão do Claude.

## Fora desta fatia, decidido na spec

- **Ligação com a pasta** (o vínculo, neste computador, entre um Projeto e uma pasta) mora só na configuração local do desktop,
  por servidor, usuário e projeto; **nunca na API**, porque o caminho é desta máquina. A API só conhece o projeto.
- **Fim da aba Claude**: a barra da esquerda fica com Agenda, Tarefas e Artefatos mais o ícone de novo chat, e o catálogo de
  sessões em disco sai. As conversas do Claude Code feitas fora do Candeia não são listadas.
- **Card de agente com status** (glifo e palavra), na lista e na gaveta de execução, e as outras tarefas de agente na lista com
  as quatro gavetas da ADR 0023: sem mudança de contrato, só do desktop.

## Alternativas rejeitadas

- **Um tipo de tarefa novo (`local_chat`)**: duplicaria a lista, o detalhe e a situação da tarefa `chat`. A rota `local` é só
  mais um valor de `mode`.
- **Uma chave de dispositivo própria**: o desktop já tem a sessão do usuário, e a conversa é do usuário; uma chave a mais seria
  mais um segredo para guardar sem proteger nada novo.
- **Relatar com 410 o turno fechado** (como o deploy): a conversa continua; o 410 desligaria o relato de turnos futuros legítimos.
- **Executar o `claude` na VPS para a conversa não depender da máquina**: não edita a aplicação desta máquina, que é o ponto.

## Consequências

- Uma migration (`0014_chat_local`) cria `local_chats`; o `CHECK` de `tasks` não muda. As conversas existentes não mudam.
- `RequestRoute`, `AgentTraceDto.route`, `TaskCardDto` e `RequestDto` ganham a rota local; o web e o Android só compilam com
  isso, e o desenho dela (rota "Claude (local)", campo desligado com a explicação) é o ticket #287.
- O desktop (ticket #288) manda o relato com a sessão do usuário, guarda o que a API não aceitou (rede, 5xx) e reenvia em ordem, e
  trata 401 pelo fluxo de sessão expirada que já tem.
