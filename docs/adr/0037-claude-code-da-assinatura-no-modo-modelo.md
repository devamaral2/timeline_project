---
status: accepted
date: 2026-12-08
---

# O Claude Code da assinatura é um provedor do modo modelo, só na máquina do dono

> Nota ([ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md)): o provedor `claude_code` roda no worker, pelo pacote `packages/claude-code`, e não mais na API; a API usa o pacote só para as opções do modelo e para `/model/claude-code/commands`. O gate (`BRAID_CLAUDE_CODE`, só o dono da máquina) é o mesmo.

> Emenda ([ADR 0070](./0070-saem-os-segredos-combinados.md), 2026-12-22): o dono da máquina deixa de ser o `MCP_OWNER_USER_ID`; é o usuário que o auth devolve para a chave de acesso que a máquina guarda (`BRAID_OWNER_ACCESS_KEY`). Sem chave, ou com ela recusada ou revogada, o provedor fica desligado; em produção, sempre.

Altera a [ADR 0019](./0019-modo-modelo-no-chat.md): a alternativa "a assinatura Pro/Max pelo Claude Agent SDK", rejeitada
lá, entra com limites. Altera a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) no ponto em que ela diz
que a API nunca executa o `claude`: em desenvolvimento, na máquina do dono, a API passa a executá-lo para este provedor. As
conversas de rota `local` relatadas pelo desktop não mudam.

## Contexto

O dono quer usar o Claude Code da assinatura dele direto no chat do app, como o t3code faz: os pedidos vão ao `claude` desta
máquina, com o login da assinatura em vez de uma chave de API, e os comandos `/` do Claude Code (os nativos, as skills e os
comandos dos plugins) funcionam no campo do chat. O uso pedido é o do agente da agenda, o de código e outros: o conjunto
inteiro de ferramentas do Claude Code. A API de produção roda na VPS, onde o `claude` não tem o login do dono.

## Decisão

1. **Um provedor do modo modelo, `claude_code`.** Entra no seletor como "Claude (assinatura)", depois dos outros. Os
   modelos são os que o próprio `claude` anuncia (o "Padrão do Claude Code" e os apelidos `opus`, `sonnet`, `haiku`...);
   o esforço é o do seletor. `/claude` continua sendo a Anthropic pela chave de API: nenhum comando novo de modo.
2. **Só em desenvolvimento, por enquanto.** O provedor existe quando `BRAID_CLAUDE_CODE=on`, ou, sem a variável, quando a
   API roda com `NODE_ENV=development` (o `pnpm dev` e as worktrees desta máquina). Em produção ele não aparece e a rota dos
   comandos responde 404. `BRAID_CLAUDE_CODE=off` desliga em qualquer ambiente; o valor vale sem diferenciar maiúsculas,
   e um que não é `on` nem `off` desliga.
2a. **Só o dono.** O `claude` roda com as permissões do dono da máquina, então o provedor só atende o
   dono da máquina, com ou sem as ferramentas da agenda ligadas. O dono é o usuário que o auth devolve para a chave de acesso (`bak_`)
   que a máquina guarda em `BRAID_OWNER_ACCESS_KEY` (ADR 0070; `POST /internal/access-keys/owner`, guardado por 30 s, e 5 s quando
   o auth recusa). Sem a chave, ou com a chave recusada ou revogada, o provedor não liga; em produção ninguém a define, e ele
   fica sempre desligado. A chave não chega ao processo `claude`. A rota do modelo responde 403 a outra pessoa, a dos comandos responde 404, e o
   `ModelTurnWorker` recusa o turno `claude_code` de outro usuário, venha ele de que rota vier.
3. **Só a assinatura.** Antes de oferecer o provedor, a API lê o `initialize` do `claude` (uma conversa que nunca manda
   mensagem, sem hooks e sem gravar sessão; guardado por cinco minutos, ou 30 segundos quando falha). Com uma chave de API
   ou um provedor de nuvem no lugar do login, ou sem login, o provedor sai do seletor. O processo filho nunca recebe as
   variáveis `ANTHROPIC_*` da API (com a chave, ele cobraria a chave), as de uma sessão do Claude Code que tenha aberto a
   API, nem os segredos da API; o `CLAUDE_CONFIG_DIR` fica, porque é ele que escolhe a conta.
4. **O turno é o loop do próprio Claude Code.** O `ModelTurnWorker` manda a mensagem como a pessoa escreveu ao
   `ClaudeCodeAgent`, que roda o Agent SDK com o prompt do Claude Code mais o do app, a data, o fuso e o id da conversa. A
   agenda chega pelo MCP do app como o servidor `braid`, com o token do MCP e o modelo no cabeçalho (o que ele cria sai
   assinado como Anthropic). Ninguém aprova ferramentas pelo app: o modo de permissão é o automático, o que ele não sabe
   decidir é recusado e as perguntas interativas ficam desligadas. Um turno pode durar até 30 minutos (o job renova o
   lease enquanto ele roda); o chat espera um minuto a mais antes de dar o pedido por perdido. O turno que volta da fila
   já em `running` (a API reiniciou no meio, como faz o `pnpm dev` a cada arquivo salvo) termina com aviso em vez de
   se repetir: o Claude Code já pode ter rodado comandos e editado arquivos.
5. **A conversa é a sessão do Claude Code.** O primeiro turno abre uma sessão e guarda o id dela na tarefa de chat
   (`tasks.data.claudeSessionId`); os turnos seguintes a retomam, sem mandar o histórico. Se a sessão sumiu do disco, o
   turno abre outra em vez de falhar a conversa.
6. **O rastro é o do modo modelo.** Pensamentos, ferramentas (com nomes em português; as da agenda com os do Hermes), o
   modelo, os tokens e o custo estimado que o Claude Code calcula. Os passos dos subagentes ficam dentro do passo do
   subagente.
7. **Os comandos `/` no chat.** `GET /api/requests/model/claude-code/commands` devolve os comandos que a conversa aceita:
   os do anúncio do `claude`, menos os nativos que só fazem sentido no terminal ou que o app faz de outro jeito (`/model`,
   `/clear`, `/login`...). Com a assinatura escolhida, a barra `/` do chat lista os do app primeiro e depois os do Claude
   Code; Enter ou Tab completam um nome pela metade, e o nome inteiro vai como mensagem. Com a assinatura escolhida, a
   mensagem fora de um modo vai ao Claude Code pela rota do modelo, não ao assistente da agenda (a escolha é lida depois
   das opções, também na primeira mensagem); a conversa que já era do assistente segue nele. Uma só escolha decide a rota
   e vai no pedido: a do modelo da conversa (deixada com `/app`) ou, numa nova, a do seletor. Um pedido por passos
   (`POST /api/requests` e a edição pelo detalhe) não guarda a escolha `claude_code`: os passos rodam no modelo do
   servidor, o artefato sai assinado por ele, e o despacho nunca entrega um pedido de configuração ao Claude Code (nem
   quando ele é o único provedor). A lista de comandos é da conta que a leu, e a barra `/` que abre a lê de novo depois
   dos cinco minutos.
8. **O Android vem num PR vinculado**, com a linha em `docs/mobile-parity.md`.

## Alternativas rejeitadas

- **Um modo novo (`/claude-code`).** A pessoa pediu que a escolha do provedor bastasse; um modo a mais repetiria o seletor.
- **Executar o `claude` na VPS.** Lá não há o login do dono nem os projetos desta máquina.
- **Chamar a API da Anthropic com o token da assinatura.** Fora do `claude`, é um cliente não oficial falando em nome da
  assinatura; o Agent SDK roda o próprio executável instalado.

## Consequências

- O risco que a ADR 0019 apontou continua como ela o escreveu: os termos da Anthropic pedem chave de API para apps feitos
  com o Agent SDK, e usar o login da assinatura arrisca a conta. O dono aceita esse risco para o uso local e só dele: o
  `claude` dele, com o login dele, na máquina dele (as ferramentas do modo modelo já são só do dono, item 7 da ADR
  0019). Ligar o provedor em produção pede outra decisão.
- O Claude Code roda com as permissões do dono nesta máquina, na pasta `~/Documents/projects` (ou `BRAID_CLAUDE_CWD`): ele
  pode editar código, rodar comandos e abrir subagentes. O modo automático é a única barreira.
- O uso entra no limite da assinatura, não na conta da API. O custo no rastro é a estimativa do Claude Code, não uma
  cobrança.
- O pacote nativo do `claude` que o Agent SDK traz fica fora do `pnpm install` (`overrides` em `pnpm-workspace.yaml`): o SDK
  usa o `claude` instalado na máquina (`BRAID_CLAUDE_EXECUTABLE`, padrão `claude`).
- Um comando nativo novo do Claude Code aparece no chat sem mudança no app; se ele só fizer sentido no terminal, entra na
  lista de escondidos em `packages/claude-code/src/claude-code-commands.ts`.
