# TDD: Agente geral com papéis, MCP, skills, compactação e codemode (o laço no worker, o box só com ferramentas)

> **A ADR 0050 foi reescrita (spec #412, opção B).** A primeira versão desta ADR e deste TDD tirava o laço do agente do worker e o
> punha num serviço (`apps/agent-service`) ligado ao worker por um WebSocket; o desenho foi trocado e o código dele saiu. Hoje o
> laço roda **no worker**, e o que sobrou do serviço é o **box** (`apps/agent-box`), um servidor MCP que só executa as ferramentas
> que precisam de isolamento. O nome do arquivo ficou (`servico-do-agente.md`) para não quebrar os links. O que continua valendo:
> os papéis, a escolha pelo JEV, o MCP do app, as skills, a compactação, o codemode e as regras das ferramentas do coder. O que mudou
> está nos itens 1, 2 e 8; os demais só trocam "serviço" por "worker".

Spec: a issue "Spec: Opção B — o laço do agente fica no worker; o box só executa ferramentas" (#412, tickets #413 a #418), que
reescreve a "Spec: Serviço do agente" (#390). Decisões: ADRs 0050 a 0054.

## Contexto e objetivo

O agente geral roda **dentro do worker**: `runAgent` (`packages/agents/src/run-agent.ts`) monta o `Agent` do `pi-agent-core` 1.9.1
com as capabilities ativas (`assemble-agent.ts`) e grava cada mensagem no `agents.db`. Faltavam a ele coisas que o Pi de linha de
comando tem e que usamos todo dia, e a spec #390 as trouxe:

- **cliente MCP**: os agentes do Pi não falam com servidor MCP nenhum;
- **compactação**: uma execução parava em 40 turnos, e o histórico da conversa entrava como texto das últimas 20 trocas
  (`HISTORY_TURNS`);
- **skills e `AGENTS.md`**: o prompt era a soma das instruções das capabilities;
- **papéis**: todo pedido ao agente geral recebia o mesmo conjunto (`domain`, `web-access`, `sub-agent`);
- **codemode**: várias chamadas num script só, com o manifesto de proveniência do toolcraft.

Decidido com o dono (2026-12-17, e revisto na opção B):

1. O **laço do agente fica no worker**, que continua dono da transcrição, da retomada, do cancelamento e da posse do job. Não há
   WebSocket nem mensagem de confirmação entre dois processos. O **box** (`apps/agent-box`) é um servidor MCP por HTTP, num container, que só executa as ferramentas
   do `coder` (arquivos, shell, navegador). Um teste controlado mostrou que o lugar do laço não pesa (63 s e 253 mil tokens com o pi
   dentro do container contra 59 s e 230 mil fora); o que pesa é todas as ferramentas ficarem do mesmo lado (ADR 0050).
2. O **JEV escolhe o papel** (`organizador`, `researcher`, `coder`); na dúvida, `researcher` (ADR 0051). O nome `organizador` evita o
   `/assistente` (e `/app`), que já é o comando de voltar ao assistente da agenda.
3. **Sem o SDK do `pi-coding-agent`.** Usamos os pacotes pequenos `@earendil-works/pi-mcp` (cliente MCP) e
   `@earendil-works/pi-codemode` (sandbox). Compactação, skills, `AGENTS.md` e as tools do coder são nossos; nas partes com
   armadilha, portamos o código do `pi-coding-agent` (MIT) com atribuição, em vez de importá-lo (ADR 0052).
4. As tools de tarefas e artefatos chegam ao agente pelo **MCP do app** (`apps/mcp`), com um token de escopo da execução, que o
   **worker** assina e chama. O mesmo MCP atende usuários externos autenticados (ADR 0053).
5. **O coder só existe com o box.** As tools de arquivo e shell nunca rodam no host do worker nem fora do container.
6. **Interrupção de infraestrutura não gasta tentativa** (ADR 0050, item 6): um deploy no meio de uma execução devolve o job à
   fila sem descontar das 3 tentativas.

## Fora de escopo

- Os destinos `query`, `write` e `config` do JEV. Eles não têm laço de agente com papel e continuam como estão.
- O modo modelo (`route: "model"`, `model/pi-turn.ts`) e o `claude_code`.
- Gmail e Composio nos papéis. Uma conversa com `meta.gmailEnabled` segue no caminho de antes dos papéis, no worker, com a
  capability de dominio e o Gmail, sem o MCP do app (`destinations/agent.ts`, `usesGmail`).
- O perfil por projeto do TDD `perfil-de-agente-por-projeto.md`. Ele passa a valer **dentro** de um papel, numa spec futura
  (item 3.4).
- Clonar e sincronizar repositórios no workspace do coder (questão aberta).

## Termos

Entram em `CONTEXT.md`:

- **Box do coder**: o servidor MCP, num container, que só executa as ferramentas do `coder` (arquivos, shell e navegador). O laço
  não roda nele.
- **Diário de chamadas**: um arquivo por chamada de ferramenta no volume do box, com a chave `runId:toolCallId`; uma repetição
  recebe o resultado da primeira em vez de rodar de novo.
- **Posse do workspace**: o direito de uma execução usar a pasta de um projeto no box; uma por projeto de cada vez.
- **Interrupção**: o job tirado do worker pela infraestrutura (desligamento ou lease vencido), que não gasta tentativa.
- **Papel**: o conjunto fechado de capabilities, skills, MCPs, instruções e limites que uma execução do agente geral recebe.
  Três: `organizador`, `researcher`, `coder`.
- **Skill do papel**: um `SKILL.md` versionado no worker, listado no prompt pelo nome; não é um Arquivo do agente (ADR 0005).
- **Compactação**: trocar o começo de uma transcrição por um resumo, mantendo o fim intacto. Automática (pelo limite de
  tokens) ou manual (`/compact`).

## Design

### 1. Onde cada coisa roda

```
apps/api ──cria execução──▶ agents.db ◀──grava transcrição e atualizações── apps/worker
                                                                           │  chat-turn: JEV escolhe destino e papel
                                                                           │  destino agent ─▶ general-agent (o laço, runAgent)
                                                                           │     papéis · skills · instruções · compactação · codemode
                                                                           │     cliente MCP ─┬─▶ apps/mcp (tarefas, artefatos) ─▶ apps/api
                                                                           │                  └─▶ exa, context7, firecrawl, github, ai-memory
                                                                           ▼
                                                                  HTTP, uma requisição por chamada (POST /mcp)
                                                                           ▼
                                                  apps/agent-box (container) · só o coder: read, write, edit, bash, grep, find, ls, browser_*
```

- **O laço é do worker.** `apps/worker/src/agents/general-agent/` tem os papéis, as skills, o cliente MCP, as capabilities e o
  codemode; `chat-turn/destinations/agent.ts` monta a execução e `runAgent` a grava. O `scripts/supervisor` **não muda**: o
  container da API continua com dois processos (ADRs 0038 e 0039).
- **O box é só de ferramentas.** `apps/agent-box` não importa `@repo/agents`, o domínio, o pi nem outro app (`test/arquitetura`).
  Guarda uma pasta por projeto e o estado dele (diário, posses) no volume. Não tem chave de modelo, de MCP nem banco: o único
  segredo é o `AGENT_RUN_TOKEN_SECRET`, para conferir o token por execução.
- **Onde roda.** Em desenvolvimento, o `pnpm dev` sobe o box como mais um processo, com porta na faixa da worktree
  (`AGENT_BOX_PORT`, 3800 a 3899), quando há `AGENT_RUN_TOKEN_SECRET`. Em produção ele é um pod próprio ao lado do da API
  (`ops/production/agent-box.yaml`), alcançável só pelo pod da API (a NetworkPolicy), na porta 3800.
- **Fronteira de pacote.** A entrada `@repo/agents/runtime` (sem banco) traz o montador, o `runLoop`, o pi, as capabilities sem
  domínio, o modelo e as métricas de cache; o vocabulário que o laço e o escritor do log dividem (`LoopUpdate`, os gatilhos de
  compactação) mora em `packages/agents/src/loop-update.ts`. A API só importa `@repo/agents/store`.
- **Vocabulário.** A palavra "event" do pi fica dentro de `packages/agents`; o resto fala em mensagens e atualizações.
- **Chave liga e desliga**: sem `AGENT_BOX_URL` (ou sem o segredo), o `coder` roda como `researcher` (`role.applied`,
  `no_workspace`). Os outros papéis não dependem do box.

### 2. O worker e o box

O laço e o worker não têm protocolo próprio: o worker chama o box com o cliente MCP, **uma requisição por chamada de ferramenta**
(`POST /mcp`, sem sessão MCP), com `Authorization: Bearer <token por execução>` e `idempotency-key: <runId>:<toolCallId>` (dentro de
um script de codemode, `<runId>:<toolCallId>:<n>`). O contrato completo do box (rotas, token, diário, posse, teto, navegador) está
em [`docs/runbook/agent-box.md`](../runbook/agent-box.md). O que o TDD fixa:

- **Token.** O worker o assina com `AGENT_RUN_TOKEN_SECRET` (`@repo/runtime/run-token`): `userId`, `runId`, `projectId`, `role`,
  `exp`. O box só atende o papel `coder`; o projeto, a execução e o papel de uma chamada vêm do token, nunca de um argumento.
- **Transcrição.** O worker grava a mensagem do assistente **antes** de as tools dela rodarem, como sempre gravou. Não há espera de
  confirmação de gravação: gravar e executar são do mesmo processo.
- **Diário de chamadas.** O box grava `running` ao começar e `done` com o resultado ao acabar, por chave. Uma repetição (a
  retomada) recebe o resultado da primeira, ou espera ela acabar. O comando não depende da requisição: um deploy do worker não o
  mata. Se o próprio box reiniciou no meio, o modelo recebe "resultado desconhecido: confira o estado antes de repetir".
- **Posse do workspace.** Uma execução por projeto: a execução do token toma a pasta na primeira chamada, renova a cada uma e a
  perde depois de `AGENT_BOX_IDLE_MS` sem chamada (30 min), no `release` ou no `cancel`; uma execução com comando em andamento nunca
  a perde. Outra execução do mesmo projeto recebe erro de ferramenta. `AGENT_BOX_MAX_RUNS` (4) é o teto de execuções com posse ao
  mesmo tempo.
- **O worker continua dono de**: a posse do job (`LeaseLostError`), a retomada (a execução lê a transcrição gravada e repete as
  chamadas sem resposta com a mesma chave), o limite de turnos e o cancelamento.

| Situação | O que acontece |
| --- | --- |
| sem `AGENT_BOX_URL`, sem o segredo, ou execução sem projeto | o `coder` roda como `researcher`, `role.applied` com `reason: "no_workspace"` |
| o box não responde ao abrir a execução | igual, `reason: "box_unavailable"` |
| o box cai no meio de uma chamada | a chamada tenta de novo por até 30 s; depois é erro de ferramenta e a execução segue |
| o worker reinicia no meio de um `bash` longo | a execução retomada repete a chamada com a mesma chave: o box devolve o resultado da primeira, o comando rodou uma vez |
| o dono cancela | o worker chama `POST /v1/runs/self/cancel`: o comando morre e o workspace é liberado |
| a execução acaba (sucesso, falha, `ask_user`) | o worker chama `POST /v1/runs/self/release` |
| o worker desliga (SIGTERM) ou perde o lease | o worker não chama nada: o comando segue, o job volta à fila **sem gastar tentativa** e a retomada acha a posse e o diário |

**Interrupção não gasta tentativa.** Cada job tem `attempts` (as vezes que rodou e falhou, até 3) e `interruptions` (as vezes que a
infraestrutura o tirou do worker, até 10, migração `0007` do `agents.db`). No SIGTERM o worker devolve o job à fila na hora
(`jobs.release`) e o lease vencido (`jobs.recover`) faz o mesmo; nenhum dos dois toca `attempts`. Ver `docs/runbook/worker.md`.

**Ordem de montagem no worker:** ler o papel (item 3), abrir os MCPs do papel (item 4), carregar as skills (item 5), abrir o box
quando o papel é `coder` (item 8), montar o prompt (item 3.2), `assembleAgent` com `transformContext` da compactação (item 6).

### 3. Papéis

#### 3.1 O catálogo de papéis (no worker, em código)

Arquivo `apps/worker/src/agents/general-agent/roles/catalog.ts`:

```ts
interface RoleDefinition {
  name: "organizador" | "researcher" | "coder";
  instructions: string;            // apps/worker/roles/<nome>/AGENTS.md, lido na partida
  capabilities: string[];          // nomes do catálogo de capabilities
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
| Capabilities | `app` (MCP do app), `ask-user` | + `web-access`, `sub-agent` (só com `web-access`), `mcp`, `codemode` | + `workspace` (no box) |
| MCPs externos | nenhum (o `braid` é da capability `app`) | `exa`, `context7`, `firecrawl` | + `github`, `ai-memory` (só leitura) |
| Skills | nenhuma | `web-research` | `web-research` |
| `maxTurns` | 40 | 40 | 150 |
| Exige | | | `workspace` |

- O `researcher` **contém** o `organizador`: por isso ele é o fallback do JEV (ADR 0051). Errar para o researcher custa
  alguns tokens; errar para o organizador deixa um pedido de pesquisa sem internet.
- **Coder sem box.** Se o papel pede `workspace` e o worker não tem `AGENT_BOX_URL` e o segredo, ou o box não responde ao abrir a
  execução, ela roda como `researcher` e o worker grava `role.applied { requested: "coder", applied: "researcher", reason:
  "no_workspace" | "box_unavailable" }`. Uma instrução extra diz ao modelo que ele não tem acesso a arquivos nesta execução.
- **Teste de invariante:** nenhum nome de tool se repete entre todas as capabilities e MCPs de um papel, porque `assembleAgent`
  lança erro com tool duplicada (`test/general-agent/roles.test.ts`, com as tools do `apps/mcp` de verdade).
- O `braid` não está em `mcpServers` (a capability `app` é dona dele) e o `ai-memory` do coder só tem as tools de leitura
  (`mcpAllowTools`). O navegador não é um MCP do papel: as tools `browser_*` chegam pela capability `workspace`, do box. Sem o MCP do
  app ou sem o token, o papel roda sem as tools do app e o worker grava `capability.unavailable { name: "app" }`.

#### 3.2 Instruções por papel (o `AGENTS.md`)

- `apps/worker/roles/<papel>/AGENTS.md`, versionado. É a reescrita, por papel, das regras do `~/.pi/agent/AGENTS.md` e do
  `APPEND_SYSTEM.md` do dono. Fica de fora o que só existe na máquina dele: `obscura`, `agent-browser`, `/tmp`, os helpers do
  toolcraft. Os helpers voltam com o codemode (item 7).
- **No coder**, entra também o `AGENTS.md` (ou `CLAUDE.md`) do repositório em que ele trabalha. O box o lê da pasta do projeto
  (`GET /v1/workspace/instructions`: sobe as pastas, do diretório de trabalho até a raiz do workspace, e junta os arquivos
  achados, do mais externo para o mais interno, como o Pi de linha de comando faz; teto de 32 KB, acima dele entra o começo e um
  aviso) e o worker o põe no fim do prompt.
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

#### 4.1 Cliente MCP no worker (capability `mcp`)

- `@earendil-works/pi-mcp` na **mesma versão** do `pi-agent-core` (1.9.1), com `McpClient`, `StdioTransport` e
  `StreamableHttpTransport`.
- **Configuração**: `apps/worker/config/mcp.json`, versionado, no formato do `~/.pi/agent/mcp.json`, mas **sem segredo**. Os
  valores vêm do ambiente do worker por `${VAR}` (1Password, escopo `api-runtime`).
  - Servidores: `exa` (HTTP), `context7` (HTTP), `firecrawl` (stdio `npx firecrawl-mcp`), `github` (HTTP com token pessoal no
    cabeçalho, sem OAuth), `ai-memory` (HTTP, por `AI_MEMORY_URL`), `braid` (o `apps/mcp`, item 4.2). O `playwright` saiu: o navegador
    é do box.
  - Servidor com variável faltando fica indisponível: a capability não entra, e o worker grava
    `update { type: "capability.unavailable", name, reason: "missing_env" }`. Isso não é erro.
- **Nomes**: `mcp__<servidor>__<tool>` (o `createMcpToolName` do pacote, que também cuida do limite de 64 caracteres e das
  colisões). O servidor `braid` é exceção: as tools dele entram sem prefixo (`create_task`, `list_artifacts`…), porque são as tools
  do domínio.
- **Conexão**: abre na montagem, só para os servidores do papel, em paralelo, com 10 s de limite cada. Servidor fora do ar vira
  `capability.unavailable` e a execução segue sem ele. A lista de tools de cada servidor fica em memória por 10 min, para o prompt
  não mudar entre execuções e o cache de prompt valer.
- **Saída**: o corte de `limitMcpContent` (`MCP_OUTPUT_MAX_BYTES`, 20 KB). Acima dele, o resultado diz quantos bytes foram
  cortados e como pedir menos.
- **Processos stdio**: um por servidor, por execução, com um ambiente mínimo (nunca as chaves do worker) mais o que a entrada do
  `mcp.json` declara. São encerrados no `dispose` da capability e mortos com a árvore de processos se não saírem em 5 s.

#### 4.2 O MCP do app (`apps/mcp`) para o agente e para pessoas de fora

O `apps/mcp` aceita dois tipos de credencial (ADR 0053):

1. **Token de execução**, para o agente.
   - O worker emite um token por execução: HMAC com `AGENT_RUN_TOKEN_SECRET`, contendo `userId`, `runId`, `projectId`,
     `role` e `exp` (a duração máxima da execução, `AGENT_RUN_TOKEN_TTL_MS`, padrão 6 h).
   - O `apps/mcp` confere o token e age **como aquele usuário**, preenchendo o projeto padrão das criações com o `projectId`.
   - Toda chamada de tool leva o cabeçalho `idempotency-key: <runId>:<toolCallId>`, posto pelo worker com o `toolCallId` da
     chamada em curso.
   - O `apps/mcp` repassa a chave para a API, cujo `ApiClient` já manda `idempotency-key`. A API já tem o `IdempotencyStore` do
     domínio (`claim`, `replay`, `complete`) nas rotas de criação, então **não há tabela nova**; as rotas de atualização usadas
     pelo MCP (`update_task`, `update_artifact`, `update_recurrence`) também aceitam a chave.
   - As escritas passam por MCP → API, e não por um job no worker, porque a tool precisa da resposta na hora.
2. **Pessoa de fora**: o bearer emitido pelo `apps/auth`, conferido pelo gateway, como na issue #356. O dono continua com o
   `MCP_TOKEN` até essa fase.

`ask_user` **não** vai para o MCP: é uma capability do worker, que guarda a pergunta em `run.meta.askUser` e fecha o turno com ela
como resposta (a execução fica Aguardando resposta, ADR 0046).

### 5. Skills

- `apps/worker/skills/<nome>/SKILL.md`, versionado, no formato das skills dos agentes de código (frontmatter com `name` e
  `description`). Entram as skills de `~/.pi/agent/skills` que servem a um papel; as do Omarchy e as de estudo ficam de fora.
- O prompt lista só nome e descrição das skills do papel. A tool `read_skill(name)` devolve o corpo. Arquivos de apoio
  (`references/…`) saem por `read_skill(name, path)`, confinados à pasta da skill, sem `..` nem symlink, como faz
  `packages/agent-files`.
- **Skill com scripts** (pasta `scripts/`) só entra em papel com `workspace`. `assertRoleSkills` confere na partida e derruba a
  subida do worker se faltar.
- A capability `skills` não está na lista `capabilities` dos papéis: o worker a acrescenta por último a `active` quando o papel tem
  skills. Só `web-research` foi escolhida.
- Não confundir com as skills do `AGENT_FILES_DIR` (ADR 0005), que o dono edita pelo app. Ligá-las aos papéis é uma questão
  aberta.

### 6. Compactação

#### 6.1 Dentro de uma execução (automática)

- Feita no `transformContext` do `Agent`, que o `pi-agent-core` 1.9.1 chama antes de cada chamada ao modelo.
- **Configuração por papel** (`CompactionSettings`):
  - `enabled`;
  - `thresholdPercent`: padrão 0,8 da `contextWindow` do modelo, do `Model` do pi-ai;
  - `keepRecentTokens`: padrão 20.000 (40.000 no coder);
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
- **Gravação**: o worker grava a linha `compaction` no log da execução (sem mexer na transcrição), no mesmo processo que
  compactou. Na retomada, o worker monta a transcrição a partir do último `compaction` gravado: uma mensagem de usuário com o
  resumo, depois as mensagens de `firstKeptSeq` em diante.
- **Estouro**: se o provedor recusa por contexto grande demais (o pi-ai devolve `stopReason: "error"` com a mensagem de
  overflow), o laço compacta com `trigger: "overflow"` e repete a chamada uma vez.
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

- O histórico deixou de ser "as últimas 20 trocas" (`HISTORY_TURNS`) e é **um orçamento de tokens**: as trocas mais recentes
  até `historyBudgetTokens` (padrão 30.000), mais o resumo da conversa.
- O resumo da conversa fica em `agent_conversations.meta.summary`, com `summarizedThroughTurnId`. É gerado:
  - automaticamente, quando as trocas fora do orçamento passam de 30.000 tokens;
  - ou por `/compact`.

### 7. Codemode

- Capability `codemode` no `researcher` e no `coder`, com `@earendil-works/pi-codemode` 1.9.1 (`InlineCodemodeSandbox`,
  `renderDeclarations`). **Roda no worker**; só as chamadas do script ao `bash`, ao `read`, ao `write` e ao `$keep` vão ao box
  (ADR 0054).
- **A tool `codemode(source)`** roda um script que chama as tools das **outras capabilities ativas** como funções `async`. As
  declarações são geradas dos schemas delas.
  - Ficam de fora: a própria `codemode`, `ask_user` e as tools com `risk: "write"` do MCP `braid`. Escrita no domínio continua
    uma chamada por vez, visível e idempotente por `toolCallId`. A escrita é recusada com um erro que manda chamar a tool direto
    (a tool existe na VM só para isso). As tools de MCP externo sem `readOnlyHint` também ficam de fora, a menos que o servidor
    traga `"readOnly": true` em `config/mcp.json`; estas nunca se repetem depois de uma queda (`replay: "never"`).
- **Portado do toolcraft** (`pi-toolcraft/src/codemode-helpers.ts` e `provenance.ts`):
  - os helpers `$unwrap`, `$json`, `$clip`, `$keep` e `$settled`;
  - o **manifesto `<codemode_provenance>`** no fim de cada resultado, que diz de qual chamada veio cada dado, além de listar as
    chamadas. Ele existe porque o script podia misturar dados de chamadas diferentes e injetar dado errado no contexto.
- **Idempotência**: cada chamada de dentro do script recebe a chave `<runId>:<toolCallId>:<n>`, com `n` na ordem das chamadas.
  A retomada repete o script inteiro, e as chamadas repetidas devolvem o mesmo resultado (o diário do box, para as do box).
- O `$keep` grava pelo `write` do box, em `.codemode/<toolCallId>/` da pasta do projeto, e por isso só existe no `coder`. O
  `store()` vale só dentro de um script (a retomada repete o script, e um store que atravessasse scripts o faria divergir). O corte
  da saída acima do limite traz o caminho do arquivo com o texto inteiro, no `coder`; no `researcher`, sem disco, só avisa.

### 8. O coder e o box

- **Capability `workspace`** (no worker; as tools rodam no box): `read` (texto e imagens), `edit`, `write`, `bash`, `grep`, `find` e
  `ls`, confinadas à pasta do projeto em `WORKSPACE_ROOT`, mais as tools `browser_*` do `@playwright/mcp` (versão fixada no
  `package.json` do box, um processo por execução, perfil em memória). Só existe com o box (`AGENT_BOX_URL`).
- **Lições do toolcraft que viram regras das tools**:
  - **Ler antes de editar.** O `edit` só aceita arquivo lido nesta execução e falha se ele mudou no disco depois da leitura.
  - **Edição por texto exato.** O `old_text` tem de aparecer uma única vez. O erro diz quantas ocorrências achou e pede mais
    contexto. A busca tolerante é portada do `edit-diff.js` do pi.
  - **Corte da saída.** Acima de 2.000 linhas ou 50 KB, o resultado traz o começo, o fim e o caminho do arquivo com o texto
    inteiro. Portado do `truncate.js`.
  - **Fila de escrita por arquivo**, para duas tools em paralelo não se atropelarem.
  - **`bash`**: limite de tempo; a árvore de processos morre no cancelamento; o comando não depende da requisição (segue se o
    cliente sair). O gate do `permission-gate.ts` do toolcraft barra comandos destrutivos, e o motivo volta como resultado da
    tool. O `bash` **não é confinado** (um comando pode ir a outro projeto ou ao `.box`): a fronteira é o container.
- **Imagem**: `apps/agent-box/Dockerfile` instala Node, o box compilado, `git`, `ripgrep`, `fd` e o Chromium do Debian (o
  `@playwright/mcp` o usa por `AGENT_BOX_CHROMIUM_PATH`). O compose do app publica só a porta do box.

## Fases e sub-issues

A primeira versão (spec #390) entregou as fases 1 a 11 abaixo, com o laço num serviço. A opção B (spec #412) as mantém, move o laço
de volta ao worker e transforma o serviço no box, em seis tickets (#413 a #418): a interrupção que não gasta tentativa, o laço com
papéis no worker, o box como servidor MCP de ferramentas, o coder no worker com as mãos no box, o navegador do coder no box e, por
fim, a contração do caminho remoto (o cliente e o protocolo do WebSocket e as variáveis do serviço saíram do código, dos scripts e
do ambiente) e esta documentação.

**Regra de toda fase que acrescenta um tipo de atualização ou um campo** (`role.applied` e `roleSource`, `capability.unavailable` e
`mcp.connected`, `compaction`) **a `packages/contracts`**:

- rodar `pnpm --filter @repo/mobile run test` antes de abrir o PR;
- conferir se o Android publicado ignora um tipo que não conhece. Se quebrar, o PR corrige isso primeiro;
- se a aba "Processo" mostrar a atualização, fazer a mesma mudança no web e no Android, com a linha em
  `docs/mobile-parity.md`.

1. **Docs**: este TDD, as ADRs 0050 a 0054, os termos no `CONTEXT.md` e o TDD de perfil (marcado "a revisar").
2. **Laço sem banco**: a entrada `@repo/agents/runtime`, `runLoop` com as capabilities que não dependem do domínio (`web-access`,
   `sub-agent`, `ask-user`).
3. **MCP do app para o agente**: token de execução, a chave de idempotência repassada (e nas rotas de atualização), as tools que
   faltam e a capability `app`. Depende de 2.
4. **Papéis e JEV**: catálogo de papéis, instruções por papel, as perguntas `web` e `code` com a medição e `role.applied`.
   Depende de 2 e 3.
5. **Cliente MCP externo**: `pi-mcp`, `config/mcp.json`, HTTP e stdio, indisponibilidade e cache da lista de tools. Depende
   de 2.
6. **Skills**: `skills/`, `read_skill` e as skills escolhidas. Depende de 4.
7. **Compactação na execução**: `transformContext`, a atualização `compaction`, a retomada a partir do resumo, o estouro e a aba
   "Processo" no web e no Android. Depende de 2.
8. **Compactação da conversa e `/compact`**: orçamento de tokens no histórico, resumo em `meta.summary` e o comando. Depende
   de 7.
9. **Coder e box**: a capability `workspace`, o `AGENTS.md` do repositório e o Dockerfile do box. Depende de 4.
10. **Codemode**: `pi-codemode`, helpers e manifesto. Depende de 4 e 5.
11. **MCP do app para pessoas de fora**: o bearer do `apps/auth` no `apps/mcp`. Depende de 3 e da #356.

## Testes

- **O laço com papéis no worker**: `apps/worker/src/agents/general-agent/*.integration.test.ts` e `test/general-agent/` rodam o
  worker de verdade com o provedor roteirizado (`testing/`), o MCP do app e a API de verdade. Os casos de
  `run-agent.integration.test.ts` precisam passar também pelo laço com papéis:
  - retomada;
  - cancelamento;
  - limite de turnos;
  - `ask_user` (Aguardando resposta);
  - interrupção sem gastar tentativa.
- **O box**: `apps/agent-box/src/server.test.ts` (o box real sobre uma pasta temporária, por HTTP: token, cada tool, confinamento,
  diário, cancelamento, posse e teto), `server.browser.test.ts` (com Chromium de verdade) e `test/general-agent/coder-box.test.ts`
  (o box como processo de verdade e o `coder` contra ele, passando pelo worker: o box caindo no meio de um `bash`, o worker
  desligando no meio de um `bash` longo, o cancelamento do dono, o codemode).
- **Compactação**:
  - testes de unidade do ponto de corte (nunca separa `toolUse` de `toolResult`) e da contagem;
  - teste de integração que compacta, derruba o worker e confere se a retomada monta o mesmo contexto.
- **MCP**: um servidor MCP falso em processo (HTTP e stdio), servidor fora do ar, variável faltando, corte da saída.
- **Papéis**: o invariante das tools e `decideRole` com a tabela de casos. As frases do JEV rodam no modelo de verdade só na
  medição (item 3.3), fora do CI.
- **Fronteiras**: `test/arquitetura` cobre o que o box pode importar (nada de `@repo/agents`, domínio, pi nem outro app).
- **Produção**: `ops/production/agent-wiring.test.mjs` confere o endereço do box e do MCP no pod da API e a NetworkPolicy do box.

## Questões abertas

- Workspace do coder: quem clona o repositório, e com qual credencial?
- As skills editáveis do `AGENT_FILES_DIR` (ADR 0005) entram nos papéis?
- A execução agendada (`scheduled-run.ts`) usa algum papel?
- A conversa com Gmail e Composio (`meta.gmailEnabled`) passa a usar os papéis? Hoje ela segue o caminho de antes, no worker, sem o
  MCP do app.
