# TDD: Serviço do agente, com papéis, MCP, skills, compactação e codemode

Spec: a issue "Spec: Serviço do agente" (label `ready-for-agent`) e as sub-issues dela. Decisões: ADRs 0050 a 0054.

## Contexto e objetivo

Hoje o agente geral roda **dentro do worker**: `runAgent` (`packages/agents/src/run-agent.ts`) monta o `Agent` do
`pi-agent-core` 1.9.1 com as capabilities ativas (`assemble-agent.ts`) e grava cada mensagem no `agents.db`. Faltam a ele
coisas que o Pi de linha de comando tem e que usamos todo dia:

- **cliente MCP**: os agentes do Pi não falam com servidor MCP nenhum;
- **compactação**: uma execução para em 40 turnos, e o histórico da conversa entra como texto das últimas 20 trocas
  (`HISTORY_TURNS`);
- **skills e `AGENTS.md`**: o prompt é a soma das instruções das capabilities;
- **papéis**: todo pedido ao agente geral recebe o mesmo conjunto (`domain`, `web-access`, `sub-agent`);
- **codemode**: várias chamadas num script só, com o manifesto de proveniência do toolcraft.

Decidido na conversa com o dono (2026-12-17):

1. O agente sai do worker para um **serviço do agente** separado (`apps/agent-service`), que depois roda no container do
   desktop (o `agent-desktop-box`). O serviço **não guarda estado**: a transcrição, a retomada, o cancelamento e a
   idempotência continuam no worker (ADR 0050).
2. O **JEV escolhe o papel** (`organizador`, `researcher`, `coder`); na dúvida, `researcher` (ADR 0051). O worker só diz o papel;
   o serviço sabe o que cada papel usa. O nome `organizador` evita o `/assistente` (e `/app`), que já é o comando de voltar ao
   assistente da agenda.
3. **Sem o SDK do `pi-coding-agent`.** Usamos os pacotes pequenos `@earendil-works/pi-mcp` (cliente MCP) e
   `@earendil-works/pi-codemode` (sandbox). Compactação, skills, `AGENTS.md` e as tools do coder são nossos; nas partes com
   armadilha, portamos o código do `pi-coding-agent` (MIT) com atribuição, em vez de importá-lo (ADR 0052).
4. As tools de tarefas e artefatos chegam ao serviço pelo **MCP do app** (`apps/mcp`), com um token de escopo da execução. O
   mesmo MCP atende usuários externos autenticados (ADR 0053).
5. **O coder só existe com o box.** As tools de arquivo e shell nunca rodam no host do worker nem do serviço fora do container.

## Fora de escopo

- Os destinos `query`, `write` e `config` do JEV. Eles não têm laço de agente e continuam no worker.
- O modo modelo (`route: "model"`, `model/pi-turn.ts`) e o `claude_code`.
- Gmail e Composio no serviço. Uma conversa com `meta.gmailEnabled` segue no caminho de hoje, dentro do worker (item 2.4).
- O perfil por projeto do TDD `perfil-de-agente-por-projeto.md`. Ele passa a valer **dentro** de um papel, numa spec futura
  (item 3.4).
- Clonar e sincronizar repositórios no workspace do coder (questão aberta).

## Termos

Entram em `CONTEXT.md`:

- **Serviço do agente**: o processo que roda o laço do agente (modelo e tools) para o worker, sem guardar estado.
- **Papel**: o conjunto fechado de capabilities, skills, MCPs, instruções e limites que uma execução do agente geral recebe.
  Três: `organizador`, `researcher`, `coder`.
- **Skill do papel**: um `SKILL.md` versionado no serviço, listado no prompt pelo nome; não é um Arquivo do agente (ADR 0005).
- **Compactação**: trocar o começo de uma transcrição por um resumo, mantendo o fim intacto. Automática (pelo limite de
  tokens) ou manual (`/compact`).

## Design proposto

### 1. Onde cada coisa roda

```
apps/api ──cria execução──▶ agents.db ◀──grava atualizações── apps/worker
                                                              │  chat-turn: JEV escolhe destino e papel
                                                              │  destino agent ─▶ RemoteAgentRunner
                                                              ▼
                                               WebSocket /v1/runs (protocolo, item 2)
                                                              ▼
                                       apps/agent-service (host agora; container do desktop depois)
                                         papéis · skills · instruções · compactação · codemode
                                         cliente MCP ─┬─▶ apps/mcp (tarefas, artefatos) ─▶ apps/api
                                                      └─▶ exa, context7, firecrawl, playwright, github, ai-memory
```

- `apps/agent-service` é um app novo do monorepo. Ele importa `packages/agents` só pelas partes com pi (`assembleAgent`,
  `loadPi`), nunca o `agents.db`. Um teste de `test/arquitetura` cobra isso: o serviço não importa `@repo/agents/store`,
  `@repo/domain`, `@repo/sqlite` nem `apps/*`.
- **Onde roda.**
  - Em desenvolvimento, o `pnpm dev` sobe o serviço como mais um processo, com porta na faixa da worktree.
  - Em produção, ele roda num **container próprio na VPS**, a imagem do `agent-desktop-box` (fase 9), ao lado do pod da
    API. O worker o alcança pela rede interna: a NetworkPolicy libera worker → serviço e serviço → `apps/mcp`.
  - O `scripts/supervisor` **não muda**: o container da API continua com dois processos (ADRs 0038 e 0039).
- **Fronteira de pacote.** Hoje a entrada `.` de `@repo/agents` exporta o `store` (com `@repo/sqlite`) junto com o
  `assembleAgent`. A fase 2 cria a entrada `@repo/agents/runtime`, sem banco, com `assembleAgent`, `loadPi`, `capability`,
  `capabilities`, `builtin-model`, `model-catalog` e `cache-metrics`. Ela cria também `@repo/agents/service-protocol` (item 2).
  O serviço só importa essas duas entradas.
- **Vocabulário.** `apps/agent-service` entra nas `RAIZES` de `test/residuos`. A palavra "event" do pi fica dentro de
  `packages/agents` (o `runLoop` mora lá); o serviço só fala em mensagens e atualizações.
- **Chave liga e desliga**: sem `AGENT_SERVICE_URL` no worker, o destino `agent` roda no worker como hoje. O caminho antigo só
  sai depois que o serviço cobrir tudo (fora desta spec).

### 2. O protocolo worker ↔ serviço

Um WebSocket por execução: `GET /v1/runs` com `Authorization: Bearer <AGENT_SERVICE_TOKEN>` (segredo do ambiente, igual nos
dois). As mensagens são JSON validadas por zod, num módulo **sem pi** exportado por `packages/agents`
(`@repo/agents/service-protocol`), para o worker e o serviço usarem os mesmos tipos.

**Worker → serviço**

| mensagem | conteúdo |
| --- | --- |
| `start` | `runId`, `userId`, `projectId`, `role`, `askUser` (só `false`, quando a execução não tem conversa: o papel fica sem `ask-user`), `model` (o `ModelChoice` já resolvido), `messages` (a transcrição a retomar, já com a compactação aplicada), `prompt` (o texto do pedido), `history` (as trocas anteriores da conversa, item 6.4), `mcpToken` (item 4), `turnsUsed` |
| `persisted` | `seq`: o worker gravou a mensagem `seq` no `agents.db` |
| `cancel` | o dono cancelou, ou o worker perdeu a posse do job |
| `answer` | a resposta do dono a um `ask_user` (retomada do `awaiting_user`) |

**Serviço → worker**

| mensagem | conteúdo |
| --- | --- |
| `message` | `seq` e uma `AgentMessage` (do assistente ou `toolResult`) |
| `compaction` | `seq`, `summary`, `firstKeptSeq`, `tokensBefore`, `tokensAfter`, `trigger` (`auto`, `overflow`, `manual`) |
| `update` | atualizações do vocabulário do produto que nascem no serviço: `role.applied`, `capability.unavailable`, `mcp.connected` |
| `usage` | o custo de cada chamada ao modelo, como `cache-metrics.ts` já registra |
| `awaiting_user` | a pergunta do `ask_user` |
| `end` | `reason`: `done`, `turn_limit`, `cancelled`, `error` (com a mensagem) |

**A regra que preserva a retomada de hoje:** a mensagem do assistente é gravada **antes** de as tools dela rodarem. No serviço,
o `beforeToolCall` da primeira tool de uma mensagem espera o `persisted` daquele `seq`; sem ele em 30 s, o serviço encerra
com `end { reason: "error" }`. O worker continua dono de:

- **posse do job** (`LeaseLostError`): perdeu a posse, manda `cancel` e fecha o socket;
- **retomada**: num worker novo, a execução abre outro `start` com a transcrição gravada. As chamadas sem resposta rodam de novo
  com o mesmo `toolCallId`, e as escritas pelo MCP são idempotentes por `runId:toolCallId` (item 4);
- **limite de turnos**: `turnsUsed` vai no `start`, e o serviço aplica o `maxTurns` do papel.

O serviço caiu no meio: o socket fecha sem `end`. O worker trata como queda de worker (a execução volta para a fila com a
transcrição gravada), sem contar como erro do modelo.

`runAgent` se divide em duas metades, com os mesmos testes de integração passando nas duas:

- **persistência** (worker): `RemoteAgentRunner`, que fala o protocolo e grava o log;
- **laço** (serviço): `runLoop`, o que hoje fica entre `assembleAgent` e o fim do laço.

**Ordem de montagem no serviço:** ler o papel (item 3), abrir os MCPs do papel (item 4), carregar as skills (item 5), montar o
prompt (item 3.2), `assembleAgent` com `transformContext` da compactação (item 6).

### 3. Papéis

#### 3.1 O catálogo de papéis (no serviço, em código)

Arquivo `apps/agent-service/src/roles/catalog.ts`:

```ts
interface RoleDefinition {
  name: "organizador" | "researcher" | "coder";
  instructions: string;            // roles/<nome>/AGENTS.md, lido na partida
  capabilities: string[];          // nomes do catálogo de capabilities do serviço
  mcpServers: string[];            // nomes de config/mcp.json (item 4)
  mcpAllowTools?: Record<string, string[]>; // por servidor; sem entrada, todas as tools do servidor
  skills: string[];                // nomes de skills/ (item 5)
  maxTurns: number;
  compaction: CompactionSettings;  // item 6
  requires?: ("workspace")[];      // o coder exige o box
}
```

| | `organizador` | `researcher` | `coder` |
| --- | --- | --- | --- |
| Para quê | criar, consultar e atualizar tarefas, artefatos, rotinas e recorrências | o do organizador, mais pesquisa na internet; não mexe em arquivos | o do researcher, mais código, arquivos, shell e navegador |
| Capabilities | `app` (MCP do app), `ask-user` | + `web-access`, `sub-agent` (só com `web-access`), `codemode` | + `workspace`, `codemode` |
| MCPs | `braid` | + `exa`, `context7`, `firecrawl` | + `playwright`, `github`, `ai-memory` |
| Skills | nenhuma | `web-research` | `web-research`, mais as escolhidas na fase 6 |
| `maxTurns` | 40 | 40 | 150 |
| Exige | | | `workspace` |

- O `researcher` **contém** o `organizador`: por isso ele é o fallback do JEV (ADR 0051). Errar para o researcher custa
  alguns tokens; errar para o organizador deixa um pedido de pesquisa sem internet.
- **Coder sem box.** Se o papel pede `workspace` e o serviço não roda no container (`AGENT_SERVICE_SANDBOX` diferente de
  `container`), a execução roda como `researcher` e o serviço manda `update { type: "role.applied", requested: "coder",
  applied: "researcher", reason: "no_workspace" }`. Uma instrução extra diz ao modelo que ele não tem acesso a arquivos
  nesta execução.
- **Teste de invariante:** nenhum nome de tool se repete entre todas as capabilities e MCPs de um papel, porque
  `assembleAgent` lança erro com tool duplicada (`test/agent-service/roles.test.ts`, com as tools do `apps/mcp` de verdade).
- **Como ficou na fase 4:** o catálogo só lista as capabilities que o serviço já tem (`workspace` e `codemode` entram nas fases 9
  e 10), o `braid` não está em `mcpServers` (a capability `app` é dona dele) e o `ai-memory` do coder só tem as tools de leitura
  (`mcpAllowTools`). Sem o MCP do app ou sem o token, o papel roda sem as tools do app e o serviço manda
  `capability.unavailable { name: "app" }`.

#### 3.2 Instruções por papel (o `AGENTS.md`)

- `apps/agent-service/roles/<papel>/AGENTS.md`, versionado. É a reescrita, por papel, das regras do `~/.pi/agent/AGENTS.md`
  e do `APPEND_SYSTEM.md` do dono. Fica de fora o que só existe na máquina dele: `obscura`, `agent-browser`, `/tmp`, os helpers
  do toolcraft. Os helpers voltam com o codemode (item 7).
- **No coder**, entra também o `AGENTS.md` (ou `CLAUDE.md`) do repositório em que ele trabalha. O serviço sobe as pastas, do
  diretório de trabalho até a raiz do workspace, e junta os arquivos achados, do mais externo para o mais interno, como o Pi
  de linha de comando faz. Teto de 32 KB; acima dele, entra o começo e um aviso.
- **Ordem do prompt do sistema**, estável para o cache: instruções do papel → instruções das capabilities ativas → lista de
  skills → `AGENTS.md` do repositório. A data e o projeto entram na primeira mensagem do usuário, não no prompt do sistema.

#### 3.3 A escolha pelo JEV

- `packages/routing` ganha duas perguntas independentes, respondidas **na mesma chamada** (sem latência a mais): `web`
  ("o pedido precisa de informação da internet, atual ou de fora do app?") e `code` ("o pedido é sobre código, arquivos ou um
  repositório?").
- Só vale quando o destino é `agent`. A função pura `decideRole(answers)` decide:
  - `code` sim e certo → `coder`;
  - senão, `web` sim e certo → `researcher`;
  - `web` e `code` não, e os dois certos → `organizador`;
  - qualquer outro caso (palpite, roteadora fora do ar, `fallback:`) → `researcher`.
- "Certo" é o mesmo critério de hoje: `isAccepted`, com certeza mínima de 0,7.
- A decisão entra na atualização `routing.decision` que já existe (campos novos `role`, `roleSource`), sem tipo novo.
- **Medir antes de ligar.** A ADR 0020 mostrou que perguntas a mais derrubam a certeza das outras (com 7 perguntas, 27 de 28
  pedidos caíram no fallback). Indo de 3 para 5 perguntas, roda-se o conjunto de frases de `packages/routing` antes e depois.
  Se a taxa de fallback dos destinos `query`, `write` e `config` subir mais de 5 pontos, as duas perguntas vão numa segunda
  chamada, feita só quando o destino é `agent`.

#### 3.4 E o perfil por projeto?

O TDD `perfil-de-agente-por-projeto.md` entra no repositório com este, marcado como "a revisar". O papel substitui a "base"
dele. O perfil por projeto, quando vier, só poderá **restringir** um papel (tirar um MCP, uma skill), nunca ampliar.

### 4. MCP

#### 4.1 Cliente MCP no serviço (`capability` `mcp`)

- `@earendil-works/pi-mcp` na **mesma versão** do `pi-agent-core` (1.9.1), com `McpClient`, `StdioTransport` e
  `StreamableHttpTransport`.
- **Configuração**: `apps/agent-service/config/mcp.json`, versionado, no formato do `~/.pi/agent/mcp.json`, mas **sem segredo**.
  Os valores vêm do ambiente por `${VAR}` (1Password).
  - Servidores: `exa` (HTTP), `context7` (HTTP), `firecrawl` (stdio `npx firecrawl-mcp`), `playwright` (stdio
    `npx @playwright/mcp`), `github` (HTTP com token pessoal no cabeçalho, sem OAuth), `ai-memory` (HTTP; no container o
    endereço do host, por `AI_MEMORY_URL`), `braid` (o `apps/mcp`, item 4.2).
  - Servidor com variável faltando fica indisponível: a capability não entra, e o serviço manda
    `update { type: "capability.unavailable", name, reason: "missing_env" }`. Isso não é erro.
- **Nomes**: `mcp__<servidor>__<tool>` (o `createMcpToolName` do pacote, que também cuida do limite de 64 caracteres e das colisões). O servidor `braid` é exceção: as tools dele entram sem
  prefixo (`create_task`, `list_artifacts`…), porque são as tools do domínio.
- **Conexão**: abre na montagem, só para os servidores do papel, em paralelo, com 10 s de limite cada. Servidor fora do ar
  vira `capability.unavailable` e a execução segue sem ele. A lista de tools de cada servidor fica em memória por 10 min, para
  o prompt não mudar entre execuções e o cache de prompt valer.
- **Saída**: o corte de `limitMcpContent` (`MCP_OUTPUT_MAX_BYTES`, 20 KB). Acima dele, o resultado diz quantos bytes foram
  cortados e como pedir menos.
- **Processos stdio**: um por servidor, por execução. São encerrados no `dispose` da capability e mortos com a árvore de
  processos se não saírem em 5 s.

#### 4.2 O MCP do app (`apps/mcp`) para o agente e para pessoas de fora

Hoje o `apps/mcp` aceita um único `MCP_TOKEN` e age sempre como `MCP_OWNER_USER_ID`. Ele passa a aceitar dois tipos de
credencial:

1. **Token de execução**, para o serviço do agente.
   - O worker emite um token por execução: HMAC com `AGENT_RUN_TOKEN_SECRET`, contendo `userId`, `runId`, `projectId`,
     `role` e `exp` (a duração máxima da execução).
   - O `apps/mcp` confere o token e age **como aquele usuário**, preenchendo o projeto padrão das criações com o `projectId`.
   - Toda chamada de tool leva o cabeçalho `idempotency-key: <runId>:<toolCallId>`, posto pelo serviço com o `toolCallId` da
     chamada em curso.
   - O `apps/mcp` repassa a chave para a API, cujo `ApiClient` já manda `idempotency-key`. A API já tem o
     `IdempotencyStore` do domínio (`claim`, `replay`, `complete`) nas rotas de criação, então **não há tabela nova**.
   - O que falta: as rotas de **atualização** usadas pelo MCP (`update_task`, `update_artifact`, `update_recurrence`) também
     aceitarem a chave, ou mostrarem que repetir dá o mesmo resultado.
   - As escritas passam por MCP → API, e não por um job no worker, porque a tool precisa da resposta na hora.
2. **Pessoa de fora**: o bearer emitido pelo `apps/auth`, conferido pelo gateway, como na issue #356. O dono continua com o
   `MCP_TOKEN` de hoje até essa fase.

**Tools que faltam no `apps/mcp`** para o organizador fazer o que o agente faz hoje:

- `apply_changes` (o lote do `domain-capability`);
- as ações de conversa (`conversation-actions`) que ainda não têm tool;
- `ask_user`, que **não** vai para o MCP. É uma capability do serviço que vira a mensagem `awaiting_user` do protocolo.

A sub-issue da fase 3 começa por uma tabela que compara as tools e o comportamento do `domain-capability` com as do
`apps/mcp`.

### 5. Skills

- `apps/agent-service/skills/<nome>/SKILL.md`, versionado, no formato das skills dos agentes de código (frontmatter com `name`
  e `description`). Entram as skills de `~/.pi/agent/skills` que servem a um papel; as do Omarchy e as de estudo ficam de
  fora.
- O prompt lista só nome e descrição das skills do papel. A tool `read_skill(name)` devolve o corpo. Arquivos de apoio
  (`references/…`) saem por `read_skill(name, path)`, confinados à pasta da skill, sem `..` nem symlink, como faz
  `packages/agent-files`.
- **Skill com scripts** (pasta `scripts/`) só entra em papel com `workspace`. Um teste de invariante cobra isso.
- Não confundir com as skills do `AGENT_FILES_DIR` (ADR 0005), que o dono edita pelo app. Ligá-las aos papéis é uma questão
  aberta.
- **Como ficou na fase 6:** `src/skills/` (o catálogo, `read_skill` e o invariante `assertRoleSkills`, conferido na partida). A
  capability `skills` não está na lista `capabilities` dos papéis: o serviço a acrescenta por último a `active` quando o papel tem
  skills. Só `web-research` foi escolhida (reescrita para as tools dos papéis); `normalization`, `obscura` e `impeccable` ficaram
  de fora. O invariante dos `scripts/` lê o campo `requires` do catálogo, não o código da fase 9.

### 6. Compactação

#### 6.1 Dentro de uma execução (automática)

- Feita no `transformContext` do `Agent`, que o `pi-agent-core` 1.9.1 chama antes de cada chamada ao modelo.
- **Configuração por papel** (`CompactionSettings`):
  - `enabled`;
  - `thresholdPercent`: padrão 0,8 da `contextWindow` do modelo, do `Model` do pi-ai;
  - `keepRecentTokens`: padrão 20.000;
  - `reserveTokens`: padrão 16.384, o espaço para a resposta e o resumo.
- **Contagem**: o `usage` da última resposta do assistente (entrada, cache lido, cache gravado e saída), mais uma estimativa de
  4 caracteres por token para o que veio depois dela. É a mesma conta do `calculateContextTokens` do pi.
- **Ponto de corte**: andando do fim para o começo, guarda-se até `keepRecentTokens`. O corte nunca separa uma mensagem do
  assistente com `toolUse` dos `toolResult` dela, e nunca cai no meio de um lote de tools.
- **Resumo**:
  - feito pelo mesmo modelo da execução, com um prompt fixo portado do `pi-coding-agent`: objetivo, decisões, estado,
    arquivos e próximos passos;
  - um resumo anterior entra no novo, que o substitui;
  - a chamada do resumo conta em `usage` com `purpose: "compaction"`.
- **Gravação**: o serviço manda `compaction` e espera o `persisted`, igual a uma mensagem. O worker grava no log da execução.
  Na retomada, o worker monta a transcrição a partir do último `compaction` gravado: uma mensagem de usuário com o resumo,
  depois as mensagens de `firstKeptSeq` em diante.
- **Estouro**: se o provedor recusa por contexto grande demais (o pi-ai devolve `stopReason: "error"` com a mensagem de
  overflow), o serviço compacta com `trigger: "overflow"` e repete a chamada uma vez.
- **Cache**: compactar invalida o cache de prompt. O `cache-metrics.ts` marca a primeira chamada depois de uma compactação, para
  ela não puxar a taxa de acerto para baixo sem explicação.
- O código do corte, da contagem e do prompt de resumo é **portado** de `core/compaction/compaction.js` do
  `pi-coding-agent` 1.9.1 (MIT), com o cabeçalho de atribuição.

#### 6.2 Manual: `/compact`

- `/compact` sozinho, ou `/compact <instrução>`, no chat. É um comando de texto do servidor, como `/email`
  (`chat-turn/commands.ts`): compacta o histórico da conversa (item 6.4) e responde com uma linha dizendo quantos tokens ficaram.
- A instrução opcional vai para o prompt do resumo ("foque em…").
- **Paridade.** Se o comando aparece na lista de comandos do web, aparece também no Android, com a linha em
  `docs/mobile-parity.md`. Se não aparece em nenhum, nada muda na tela.

#### 6.3 O que o dono vê

- As atualizações `compaction` aparecem na aba "Processo" da execução: "Contexto resumido (120 mil → 24 mil tokens)".
- **Mudança visível**: entra no web e no Android no mesmo PR, com a linha em `docs/mobile-parity.md`.
- Antes de publicar, conferir se o Android já publicado ignora um tipo de atualização que não conhece, ou se quebra ao ler a
  execução. Esse é o mesmo cuidado da fase 1 do TDD de perfil.

#### 6.4 Entre turnos da conversa

- O histórico deixa de ser "as últimas 20 trocas" (`HISTORY_TURNS`) e passa a ser **um orçamento de tokens**: as trocas mais
  recentes até `historyBudgetTokens` (padrão 30.000), mais o resumo da conversa.
- O resumo da conversa fica em `agent_conversations.meta.summary`, com `summarizedThroughTurnId`. É gerado:
  - automaticamente, quando as trocas fora do orçamento passam de 30.000 tokens;
  - ou por `/compact`.
- Vale para os dois caminhos: o worker de hoje e o serviço.

### 7. Codemode

- Capability `codemode` no `researcher` e no `coder`, com `@earendil-works/pi-codemode` 1.9.1 (`InlineCodemodeSandbox`,
  `renderDeclarations`).
- **A tool `codemode(source)`** roda um script que chama as tools das **outras capabilities ativas** como funções `async`. As
  declarações são geradas dos schemas delas.
  - Ficam de fora: a própria `codemode`, `ask_user` e as tools com `risk: "write"` do MCP `braid`. Escrita no domínio continua
    uma chamada por vez, visível e idempotente por `toolCallId`.
- **Portado do toolcraft** (`pi-toolcraft/src/codemode-helpers.ts` e `provenance.ts`):
  - os helpers `$unwrap`, `$json`, `$clip`, `$keep` e `$settled`;
  - o **manifesto `<codemode_provenance>`** no fim de cada resultado, que diz de qual chamada veio cada dado. Ele existe
    porque o script podia misturar dados de chamadas diferentes e injetar dado errado no contexto.
- **Idempotência**: cada chamada de dentro do script recebe a chave `<runId>:<toolCallId>:<n>`, com `n` na ordem das chamadas.
  A retomada repete o script inteiro, e as chamadas repetidas devolvem o mesmo resultado.
- **Como ficou na fase 10:** `src/codemode/`. A escrita é recusada com um erro que manda chamar a tool direto (a tool existe na VM só para
  isso; as escritas do `app` e as tools de MCP externo são as que não têm `readOnlyHint` (a menos que o servidor traga `"readOnly": true` em `config/mcp.json`); estas também nunca se repetem depois de uma queda, `replay: "never"`). O manifesto diz de qual chamada veio cada valor do resultado, além de
  listar as chamadas. Sem disco no serviço, o corte da saída só avisa (não há arquivo com o texto inteiro), o `store()` vale só dentro de um
  script (a retomada repete o script, e um store que atravessasse scripts o faria divergir) e o `$keep` espera o `workspace` (fase 9). A chave de dentro é o `toolCallId` composto `<toolCallId>:<n>`.

### 8. O coder e o box

- **Capability `workspace`**: `read`, `edit`, `write`, `bash`, `grep`, `find` e `ls`, confinadas a `WORKSPACE_ROOT`
  (`/workspace` no container). Só existe com `AGENT_SERVICE_SANDBOX=container`.
- **Lições do toolcraft que viram regras das tools**:
  - **Ler antes de editar.** O `edit` só aceita arquivo lido nesta execução e falha se ele mudou no disco depois da leitura.
  - **Edição por texto exato.** O `old_text` tem de aparecer uma única vez. O erro diz quantas ocorrências achou e pede mais
    contexto. A busca tolerante é portada do `edit-diff.js` do pi.
  - **Corte da saída.** Acima de 2.000 linhas ou 50 KB, o resultado traz o começo, o fim e o caminho do arquivo com o texto
    inteiro. Portado do `truncate.js`.
  - **Fila de escrita por arquivo**, para duas tools em paralelo não se atropelarem.
  - **`bash`**: limite de tempo; a árvore de processos morre no cancelamento; a saída sai em pedaços nas atualizações. O
    `beforeToolCall` barra comandos destrutivos pela lista do `permission-gate.ts` do toolcraft, e o motivo volta como
    resultado da tool.
- **`agent-desktop-box`**: o Dockerfile instala Node, o serviço compilado, Chromium (para o `playwright`) e o `npx` dos MCPs
  stdio. O compose expõe só a porta do serviço para o worker.

## Fases e sub-issues

Cada fase é uma sub-issue, com um PR. Fases que dependem de outra ficam em pilha sobre a branch dela.

**Regra de toda fase que acrescenta um tipo de atualização ou um campo** (`role.applied` e `roleSource` na 4,
`capability.unavailable` e `mcp.connected` na 5, `compaction` na 7) **a `packages/contracts`**:

- rodar `pnpm --filter @repo/mobile run test` antes de abrir o PR;
- conferir se o Android publicado ignora um tipo que não conhece. Se quebrar, o PR corrige isso primeiro;
- se a aba "Processo" mostrar a atualização, fazer a mesma mudança no web e no Android, com a linha em
  `docs/mobile-parity.md`.

1. **Docs**: este TDD, as ADRs 0050 a 0054, os termos no `CONTEXT.md` e o TDD de perfil (marcado "a revisar").
2. **Serviço e protocolo**: as entradas `@repo/agents/runtime` e `@repo/agents/service-protocol`, `apps/agent-service` com o WebSocket, `runLoop` com as capabilities que não dependem do domínio
   (`web-access`, `sub-agent`, `ask-user`), o `RemoteAgentRunner` no worker atrás de `AGENT_SERVICE_URL`, supervisor e
   `pnpm dev`, e a retomada testada com queda no meio.
3. **MCP do app para o agente**: token de execução, a chave de idempotência repassada (e nas rotas de atualização), as tools que faltam e a capability `app` no
   serviço. Depende de 2.
4. **Papéis e JEV**: catálogo de papéis, instruções por papel, as perguntas `web` e `code` com a medição e `role.applied`.
   Depende de 2 e 3.
5. **Cliente MCP externo**: `pi-mcp`, `config/mcp.json`, HTTP e stdio, indisponibilidade e cache da lista de tools. Depende
   de 2.
6. **Skills**: `skills/`, `read_skill` e as skills escolhidas. Depende de 4.
7. **Compactação na execução**: `transformContext`, a mensagem `compaction`, a retomada a partir do resumo, o estouro e a aba "Processo" no
   web e no Android. Depende de 2.
8. **Compactação da conversa e `/compact`**: orçamento de tokens no histórico, resumo em `meta.summary` e o comando. Depende
   de 7.
9. **Coder e box**: a capability `workspace`, o `AGENTS.md` do repositório e o Dockerfile do box. Depende de 4.
10. **Codemode**: `pi-codemode`, helpers e manifesto. Depende de 4 e 5.
11. **MCP do app para pessoas de fora**: o bearer do `apps/auth` no `apps/mcp`. Depende de 3 e da #356.

## Testes

- **Protocolo**: o worker e o serviço de verdade, no mesmo processo de teste, com o provedor roteirizado
  (`testing/`). Os casos de `run-agent.integration.test.ts` precisam passar pelo caminho remoto:
  - retomada;
  - queda antes do `persisted`;
  - cancelamento;
  - limite de turnos;
  - `awaiting_user`.
- **Compactação**:
  - testes de unidade do ponto de corte (nunca separa `toolUse` de `toolResult`) e da contagem;
  - teste de integração que compacta, derruba o worker e confere se a retomada monta o mesmo contexto.
- **MCP**: um servidor MCP falso em processo (HTTP e stdio), servidor fora do ar, variável faltando, corte da saída.
- **Papéis**: o invariante das tools e `decideRole` com a tabela de casos. As frases do JEV rodam no modelo de verdade só na
  medição (item 3.3), fora do CI.
- **Fronteiras**: `test/arquitetura` cobre o que o serviço pode importar.

## Questões abertas

- Workspace do coder: um volume por projeto (`/workspace/<projectId>`)? Quem clona o repositório, e com qual credencial?
- As skills editáveis do `AGENT_FILES_DIR` (ADR 0005) entram nos papéis?
- A execução agendada (`scheduled-run.ts`) vai para o serviço, e com qual papel?
- Quando sai o caminho antigo, dentro do worker? Depende do Gmail e do Composio chegarem ao serviço.
