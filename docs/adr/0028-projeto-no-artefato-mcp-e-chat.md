---
status: accepted
date: 2026-11-29
---

# Projeto no artefato, no MCP e no chat

Continua a ADR 0022, que deu um projeto a toda tarefa.

## Contexto

A pessoa quer, sempre que gera uma tarefa ou um artefato, poder vinculá-lo a um projeto que existe ou criar um novo; e
quer perguntar por projeto, pelo MCP e pelo chat ("me mostre todas as tarefas do projeto X que não estão finalizadas").
Até aqui só a tarefa tinha projeto, o MCP não falava de projeto e o chat só sabia pôr a própria conversa num.

## Decisão

1. **Todo artefato com dono fica num projeto** (`artifacts.project_id`), como a tarefa. O global (alimento e exercício
   sem dono) não tem. A coluna aceita nulo por causa dele e porque o SQLite só aceita `REFERENCES` num `ADD COLUMN`
   assim; quem garante o resto é a gravação, pelo mesmo `resolveProjectId` das tarefas.
2. **O projeto de um artefato que nasce** é, nesta ordem: o escolhido (`projectId`, que precisa ser do usuário); o da
   primeira tarefa em que ele nasce na mesma gravação, na ordem de `taskIds` (também o alimento de uma refeição e a cópia de um alimento); o
   do modelo da série, para o artefato do modelo; o do pedido que o cria; e `diario`. Ligar a uma tarefa um artefato
   que já existe não muda o projeto dele, e mudar o projeto de uma tarefa não move os artefatos dela. A migration
   `0004_projeto_no_artefato` dá a cada artefato que já existia o projeto da primeira tarefa que o criou ou, sem ela,
   o `diario`.
3. **API.** `POST /api/artifacts` aceita `projectId`; `PATCH` também, com `null` para voltar a `diario`. A leitura
   dos artefatos traz `project`. `GET /api/tasks`, `GET /api/tasks/tracked` e `GET /api/artifacts` filtram por
   `projectId`. Guardar um vídeo do YouTube com projeto escolhido leva o documento para ele, e não para o da Leitura
   diária.
4. **MCP.** Duas ferramentas novas, `list_projects` e `create_project` (um nome que já existe devolve o projeto que
   há, com `created: false`); `projectId` na criação e na edição de tarefa, artefato e série; e `projectId` como
   filtro das três listas. Continua sem renomear nem apagar projeto. A lista de ferramentas liberadas no Hermes
   (`docs/runbook/hermes.md` e `hermes-vps.md`) ganha as duas.
5. **Chat, consulta.** A consulta do agente enxerga uma visão `projects` (só os da pessoa: `id`, `name`, `personal`) e
   a coluna `project` também em `artifacts`. O agente recebe a lista dos nomes, porque o `lower()` do SQLite não
   iguala letras acentuadas. "Não finalizadas" são os status `todo`, `toDefine`, `doing` e `inHold`; "finalizadas",
   `done`, `cancel` e `missed`, os mesmos da gaveta Finalizadas. A consulta continua só sobre tarefas de pessoa.
6. **Chat, escrita.** O agente de escrita recebe os nomes dos projetos e devolve `project` (o nome) em cada tarefa,
   artefato, série nova e mudança de tarefa ou de artefato; `null` quando a pessoa não citou projeto. O servidor acha
   o projeto sem distinguir caixa, acento nem o prefixo "projeto"; **um nome que não existe vira um projeto novo**,
   gravado no mesmo lote das entidades (se o passo falha, nenhum projeto sobra). A escolha dita vale antes do projeto
   da conversa. No modo modelo e no Hermes o caminho é o das ferramentas do MCP.
7. **Telas.** O formulário de artefato, na criação e na edição, ganha a linha "Projeto" do formulário de tarefa (a
   mesma escolha, com busca e criação); o detalhe do artefato mostra o projeto. Na criação sem escolha, o campo mostra
   o projeto da primeira tarefa ligada, e o corpo não leva `projectId`; um projeto escolhido vai sempre, também o
   `diario`. A tarefa criada pelo "+" das
   subtarefas nasce no projeto da tarefa em edição.

## Alternativas rejeitadas

- Artefato com projeto opcional (sem `diario`): duas regras diferentes para "sem escolha", e a consulta por projeto
  teria de tratar o nulo.
- No chat, recusar o nome que não existe, como faz `set_conversation_project`: a pessoa pediu para criar projetos no
  momento da criação, e o agente de escrita não pergunta nada. O risco é um nome mal entendido virar um projeto a
  mais; o agente recebe a lista para copiar o nome certo, e ainda não há como renomear nem apagar um projeto.
- Mover o artefato junto quando a tarefa muda de projeto: um artefato pode estar em várias tarefas.

## Consequências

- Um projeto criado por engano pelo chat ou pelo MCP fica: renomear e apagar continuam fora.
- O compositor do chat não tem um seletor de projeto; a escolha é dita na mensagem.
- A lista de artefatos e a de tarefas do app não ganham filtro por projeto nesta decisão.
- Reconhecer o nome do projeto no chat depende do modelo, e quando ele não reconhece a entidade vai para `diario` sem
  aviso: a linha do que foi criado não mostra o projeto. Aconteceu com "com o projeto novo, manos" no
  `claude-haiku-5-5`, que leu "manos" como gíria; a instrução do agente passou a dizer que o que vem depois de
  "projeto" é o nome. Os testes do repositório não cobrem isso, porque o resultado vem do modelo real: ao mexer no
  trecho `project` de `agents/entity.md`, vale conferir frases informais e as em que a mesma palavra não é projeto.
