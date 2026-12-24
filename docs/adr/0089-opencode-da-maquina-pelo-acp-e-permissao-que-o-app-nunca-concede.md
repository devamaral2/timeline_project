---
status: accepted
date: 2026-12-24
---

# O OpenCode da máquina pelo ACP, atrás de uma interface comum de cliente, e a permissão que o app nunca concede sozinho

Spec #501, ticket #528. Estende a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (o chat com um programa da máquina,
relatado pelo desktop) e a [ADR 0072](./0072-chave-no-servidor-assinatura-e-agentes-da-maquina.md) (os agentes instalados na máquina
são a segunda forma de usar um modelo). A #529 (Codex) e a #530 (modelo local) entram pela mesma porta.

## Contexto

Até a #525 o app do computador só conversava com o Claude Code, e isso estava espalhado: o nome "Claude (local)" nos textos, a chave
da conversa, a chave da fila de relato e o `program` do relato valendo sempre `"claude"`. O OpenCode fala o ACP (JSON-RPC por
stdin/stdout, `opencode acp`) e, **por padrão, deixa tudo rodar sem perguntar**: sem cuidado, o app seria a porta para um programa que
executa comandos e grava arquivos sem a pessoa saber.

## Decisão

1. **Uma interface comum entre a conversa na tela e o programa** (`src/agentsession.h`). `AgentSession` é a conversa viva (enviar,
   fila, interromper, responder cartões, modelo e esforço, comandos, uso) e `AgentClient` a fábrica (`openSession`) mais a checagem
   `checkSetup` (ausente, sem conta, versão que o app não conhece). O `Chat` só conhece essas duas; nada depois delas sabe qual
   programa roda. O Claude continua com o protocolo dele atrás da interface (`ClaudeLiveSession` é um `AgentSession`;
   `ClaudeAgentClient` o cria), sem mudança de comportamento. O OpenCode é o `OpenCodeClient` sobre `AcpSession` e `AcpClient` (o
   JSON-RPC). A #529 e a #530 serão um `AgentClient` cada, no mesmo lugar; nada delas foi construído aqui.
2. **Uma lista só dos programas** (`src/agentprograms.*`): o `id` do relato, o nome na tela, o nome na tela do chat local ("OpenCode
   (local)"), o executável, a variável que o troca (`CANDEIA_OPENCODE`), o comando de login, e se o app escolhe o id da sessão e dá
   nome e worktree (só o Claude). O relatório de computadores da #526 lê dela.
3. **A pessoa escolhe o programa ao abrir a conversa; cada projeto lembra o último** (chave `agent/lastProgram/<projeto>`). Com um
   programa só instalado no app não há escolha. O relato leva o programa verdadeiro, a chave da conversa e da fila de relato inclui o
   programa, e o modelo relatado é o do programa (`provedor/modelo` no OpenCode). A API já aceitava `opencode` (ADR 0032, nota da
   #525); nada mudou nela.
4. **O app nunca aprova sozinho.** O OpenCode pergunta ao cliente por `session/request_permission`; o app mostra o cartão e só então
   responde, com a opção `once` (permitir uma vez) ou `reject`. Nunca oferece "sempre" nem escolhe uma opção `always` (ela grava uma
   regra durável), não há modo de pular perguntas, e o cancelamento, o fechamento da aba e a morte do processo respondem `cancelled`.
5. **Como o programa passa a perguntar** (prova em `apps/desktop/tests/opencode-probe/permission_probe.py`, com o `opencode acp` 2.6.3
   isolado, em pasta e `HOME` descartáveis; 17 verificações): o app passa `OPENCODE_CONFIG_CONTENT` com `policies`
   (`apps/desktop/tests/fixtures/opencode/config-content.json`) que negam `experimental.tool.auto` em tudo, liberam só `read`, `glob`,
   `grep` e `question`, negam `read` de `*.env` e negam `experimental.permission.save` (nada vira regra durável). Com isso comando de
   shell, escrita, edição, busca na web e leitura fora da pasta perguntam. A configuração do projeto ou do usuário com `permissions` ou
   regras de agente hostis **não** vence a nossa, mas `policies` que liberem `experimental.tool.auto` **vencem**.
6. **Três portões, e na dúvida a conversa não abre** (a tela explica o motivo e não há como pular):
   - **versão**: só as que a prova cobriu (`2.6.x`, `opencodepolicy.cpp`); outra é recusada antes de abrir (`--version`, e de novo no
     `initialize`);
   - **configuração**: antes de qualquer sessão o app roda `opencode debug config --standalone` na pasta e confere as fontes: a nossa
     tem de estar por último, e nenhuma outra pode ter em `policies` a ação `experimental.tool.auto` nem uma ação que não seja um nome
     escrito por extenso (um padrão poderia cobri-la, embora a 2.6.3 não o aplique) (as razões são `unreadable`, `no-ours`, `outranked` e `policies`);
   - **guarda de execução**: uma ferramenta que não é de ler, buscar ou pensar (o tipo desconhecido entra na regra) e termina `completed` sem
     o app tê-la permitido é prova de que o programa não perguntou: o app encerra o processo, não manda mais nada e diz isso na tela
     (`ranUnasked`). É detecção depois do fato, não prevenção.
7. **Ambiente mínimo, por lista de permitidos**, não de proibidos: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `COLORTERM`,
   `LANG`, `LANGUAGE`, `TZ`, `TMPDIR`, `TMP`, `TEMP`, `SSH_AUTH_SOCK`, as variáveis de proxy e de certificado, `LC_*` e `XDG_*` (menos
   `XDG_RUNTIME_DIR`), mais a nossa `OPENCODE_CONFIG_CONTENT` e `OPENCODE_DISABLE_AUTOUPDATE=1`. Uma chave de API ou um `OPENCODE_*` do
   shell da pessoa não chega ao programa. O app nunca lê o arquivo de login do OpenCode.
8. **Programa ausente ou sem conta mostra o comando**: ausente (`opencode` não está no `PATH`) e sem conta
   (`opencode auth list --standalone` diz "No authenticated integrations") mostram `opencode auth login` no compositor, e nenhum
   processo `acp` é iniciado. Os comandos curtos usam `--standalone`; sem isso o programa deixa um servidor de fundo.
9. **Modelos e níveis de esforço vêm do programa** (`configOptions` da sessão: categorias `model` e `thought_level`); o app não tem
   lista própria, não oferece o modo (`build`/`plan`) e usa `session/set_config_option` para trocar. `session/cancel` interrompe o
   turno, `session/load` retoma uma conversa e repete o histórico (que o app mostra e não relata de novo).

## Limites conhecidos

- Não foram provados: plugins do OpenCode, arquivos de agente em pastas do projeto e configuração gerenciada em `/etc/opencode`. O
  portão de configuração vê as fontes que o `debug config` lista; o que ele não lista, o app não vê.
- A guarda de execução age depois que a ferramenta rodou.
- Quem configurou o provedor por `apiKey` no arquivo de configuração (sem `auth login`) é tratado como "sem conta" e fica bloqueado.
- O nome interno `claude*` (aba `kind "claude"`, `ClaudeOpener`, `claudeInfo`) ficou: é dívida de nome, não de comportamento. Os textos
  do diálogo de fechar, da janela de atalhos e do painel de uso ainda dizem Claude.
- Os comandos `/` do OpenCode vêm do `available_commands_update` e passam por `ClaudeCommands`.
- Os testes usam um `opencode` falso que fala ACP; a prova com o programa real é a sonda acima, rodada à mão, não a bateria.

## Consequências

- A tela, o relato e a fila não dizem mais "Claude" para o que não é o Claude, e as conversas do Claude seguem com os mesmos testes.
- Um programa novo (#529, #530) entra com um `AgentClient`, uma linha na lista, uma política de permissão própria e os testes dele; a
  regra do item 4 vale para todos.
- Uma versão nova do OpenCode precisa repetir a sonda antes de entrar em `provenVersions`.
