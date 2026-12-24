---
status: accepted
date: 2026-12-24
---

# O Codex da máquina pelo `codex app-server`, e a política de perguntas que o app prova vencer a configuração da pessoa

Spec #501, ticket #529. Segue a [ADR 0089](./0089-opencode-da-maquina-pelo-acp-e-permissao-que-o-app-nunca-concede.md) (a interface
comum de cliente e a regra de que o app nunca aprova sozinho) e a [ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) (o
relato dos computadores). A #530 (modelo local) entra pela mesma porta.

## Contexto

O Codex oficial tem uma interface para clientes: `codex app-server`, JSON-RPC por stdin/stdout. A conversa é uma *thread*, cada
mensagem é um *turn*, as ferramentas são *items*, e o programa pede decisão ao cliente por pedidos do servidor
(`item/commandExecution/requestApproval`, `item/fileChange/requestApproval`...). Diferente do OpenCode, o Codex já pergunta por padrão,
mas a configuração da pessoa (`config.toml`, perfis, regras de execução, ganchos, servidores MCP) pode mudar isso, e o `app-server` não
tem opção para desligar as regras da pessoa (`codex exec` tem `--ignore-rules`; o `app-server` não).

## Decisão

1. **Um `AgentClient` e uma `AgentSession` próprios** (`codexclient.*`, `codexsession.*`) sobre o `AcpClient` (a mesma fiação JSON-RPC
   por linhas) e as mesmas peças da conversa na tela (`ClaudeConversation`, `ClaudeAsks`). Uma linha na lista de programas (`codex`,
   "Codex", "Codex (local)", `$CANDEIA_CODEX`, `codex login`, e o comando de atualização `npm install -g @openai/codex@0.180`, preso à versão provada para que não instale uma que o próprio app recusaria). A API,
   o web e o Android já aceitavam `codex` (#525 a #527): nada mudou neles.
2. **A política que o app manda, sempre**: `approvalPolicy: "untrusted"` (todo comando pergunta, até `ls`), sandbox `workspace-write`
   sem rede, `approvalsReviewer: "user"` (só a pessoa aprova; nenhum modelo revisor). Vai no `thread/start`, no `thread/resume` e em
   **cada** `turn/start` (`codexpolicy.cpp`; o documento está em `tests/fixtures/codex/policy.json` e um teste o compara com o código).
   Nunca existe modo sem perguntas.
3. **A prova** (`tests/codex-probe/permission_probe.py`, contra o `codex` 0.180.0 real, em `HOME`/`CODEX_HOME` descartáveis, com um
   provedor falso em 127.0.0.1 e **sem rota para a Internet** (o script se reexecuta em `unshare -rn` e recusa rodar com rota de saída);
   nenhum login nem provedor real). Provado: a política volta repetida na resposta (`thread/start`, `thread/resume`); todo comando
   pergunta, e um patch pergunta à parte (`item/fileChange/requestApproval`, com `itemId`, `reason` e `grantRoot`); `decline` nega e o turno segue, `cancel` nega e interrompe, `accept` roda dentro do sandbox; uma resposta de erro a um
   pedido de aprovação **não** roda o comando (falha fechada). **Não vencem a política**: configuração hostil do usuário
   (`approval_policy = never`, sandbox aberto, revisor automático), perfil hostil, `default_permissions`, projeto confiável com
   `.codex/config.toml` hostil, o recurso `guardian_approval`, `ignore_rules` na configuração da thread, regras `prompt`, gancho
   `PermissionRequest` não confiável, gancho `PreToolUse` que devolve allow. **Vencem a política** (o app detecta e não abre a
   conversa): uma regra `allow` em `$CODEX_HOME/rules` ou em `.codex/rules` do projeto (confiável ou não) e um gancho
   `PermissionRequest` **confiado** (`[hooks.state."<chave>"] trusted_hash`).
4. **Portões antes de abrir** (na dúvida a conversa não abre, e a tela diz por quê; razões em `permission`): **versão** (só `0.180.x`
   foi provada: mais antiga diz como atualizar, mais nova diz que não foi testada; conferida no `--version` e de novo no
   `initialize`); **conta** (`account/read`: sem conta e pedindo login vira "sem conta", com `codex login`; o app nunca abre
   `auth.json` nem guarda e-mail ou plano); **regras** (`rules`: os arquivos `*.rules` de `$CODEX_HOME/rules` ou `~/.codex/rules`,
   `/etc/codex/rules` e `.codex/rules` da pasta e de cada pasta acima são lidos só quanto à forma das regras; qualquer regra que não diga
   `prompt` ou `forbidden` recusa, e também um comentário ou texto que imite a decisão, um arquivo oculto ou grande demais, e os pais do caminho real quando a pasta é um link); **ganchos** (`hooks`: `hooks/list` com um gancho `permissionRequest` ligado e confiado ou gerenciado);
   **MCP** (`mcp`: `config/read` com `default_tools_approval_mode`/`approval_mode` igual a `approve`); **eco** (`policy`: o que o programa
   diz estar em vigor tem de ser exatamente a política do app; cobre o que o app não enxerga, como requisitos gerenciados da máquina);
   e, durante a conversa, **revisor automático** (`item/autoApprovalReview/*` encerra a sessão).
5. **O app nunca aprova sozinho**: cada pedido vira um cartão; a resposta é só `accept` (se o programa a oferece) ou `decline`;
   nunca `acceptForSession` nem emenda de regra de execução; cancelar, fechar a aba, a morte do processo e uma falha respondem `cancel`.
   Pedido que o app não conhece (ferramenta dinâmica, pergunta ao usuário, MCP, renovação de token, nomes antigos de aprovação) e pedido
   de **outra thread** (sub-agente) são recusados com erro JSON-RPC. O nível de esforço `ultra` (que entrega o trabalho a outros agentes)
   não é oferecido.
6. **Pergunta depois de a pasta protegida falhar**: o Codex roda o comando no sandbox e, se falha, pergunta de novo
   (`approvalId: "sandbox-retry:…"`); aceitar essa segunda pergunta **roda fora do sandbox**. O cartão tem texto próprio que diz isso.
7. **Guarda de execução** (`ranUnasked`): como `untrusted` pergunta por tudo, não há isenção de "só leitura": um comando ou alteração
   de arquivo que termina (`completed`, ou `failed` de comando e arquivo) sem a pessoa ter permitido o item prova que o programa não
   perguntou; o app encerra o processo, não manda mais nada e diz isso. Outras ferramentas (MCP, dinâmicas) só contam se `completed`,
   porque uma recusa nossa as faz falhar. É detecção depois do fato, não prevenção.
8. **Ambiente mínimo, por lista de permitidos**: a mesma do OpenCode (`PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `COLORTERM`,
   `LANG`, `LANGUAGE`, `TZ`, `TMPDIR`, `TMP`, `TEMP`, `SSH_AUTH_SOCK`, proxy e certificados, `LC_*`, `XDG_*` menos `XDG_RUNTIME_DIR`) mais
   `CODEX_HOME` quando a pessoa o definiu (é onde está o login dela, que o app nunca abre). `OPENAI_API_KEY`, `CODEX_API_KEY` e
   `CODEX_ACCESS_TOKEN` não chegam ao programa.
9. **Conta e setup sem tocar em credencial**: `codex --version` (ausente, antiga, não provada) e `codex login status` (sai com erro
   quando não há conta); o estado `Outdated` é novo em `AgentSetup`, vira "outdated" na tela e sai do relato, como `Unsupported`.
10. **Modelo e esforço vêm do programa** (`model/list`: nome de exibição e níveis `supportedReasoningEfforts`); cada turno leva o
    modelo e o esforço escolhidos. O modelo relatado é o que a thread diz usar, e a API o marca como `openai`.

## Limites conhecidos

- Só `0.180` foi provado. Uma versão nova precisa repetir a sonda antes de entrar em `provenVersions`.
- **Não provado com o programa real**: uma chamada de ferramenta MCP (o portão do item 4 só lê a configuração; não se obteve uma
  chamada real), sub-agentes (`multi_agent_v1`: o app recusa os pedidos de outra thread e esconde o `ultra`, sem ter exercitado), e
  `/etc/codex/requirements.toml` e `managed_config.toml` (não dá para testar sem root; só o eco do item 4 os cobre).
- Quem entra no Codex só com uma chave de API exportada no shell (`CODEX_API_KEY`) não a repassa: a lista de permitidos a retira e a pessoa aparece como "sem conta" (`codex login` é o caminho). É a mesma escolha do OpenCode.
- O portão de regras lê arquivos de regra (nunca arquivos de login); um arquivo de regras que o app não consegue ler recusa.
- A guarda de execução age depois que a ação ocorreu.
- Uma conversa retomada mostra as `turns` que o Codex guarda; sub-agentes, planos e compactação não têm linha própria na tela.
- Os testes usam um `codex` falso (`tests/fixtures/fake-codex`) que responde com o formato das respostas reais gravadas em
  `tests/fixtures/codex/real` (sem caminho, nome de máquina nem credencial; um teste confere); a prova com o programa real é a sonda,
  rodada à mão, não a bateria.
- Na sonda, uma exploração (`account/read` + `thread/start` + um turno com o provedor padrão, sem login) e o `codex doctor` chegaram a
  falar com o provedor real (só respostas 401, sem conta nem chamada paga). Depois disso tudo roda sem rota para fora.
- A sonda também prova que o programa real aceita cada pedido que o app envia (com `jsonrpc`, os campos e o `initialized` do app), um turno
  com o modelo e o esforço listados e uma imagem `{type: image, url: data:...}` (que chega ao provedor), e a retomada com o modelo escolhido.

## Consequências

- O Codex abre pela mesma tela, com o mesmo cartão de permissão e o mesmo relato, e as conversas dos outros programas seguem com os
  mesmos testes.
- Quem tem uma regra `allow`, um gancho confiado ou um servidor MCP que se aprova sozinho vê a conversa não abrir, com o motivo.
- A #530 pode copiar o formato: portões na abertura, política em toda mensagem, sonda isolada.
