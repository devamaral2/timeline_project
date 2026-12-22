---
status: accepted
date: 2026-12-12
supersedes: [0013, 0018]
---

# Todo fluxo de IA é uma execução de agente, com um vocabulário de atualizações

Substitui a [ADR 0013](./0013-ia-sem-tabelas-proprias-e-fila-unica.md) (pedido e passo como tarefas, entradas e fila
`jobs`) e a [ADR 0018](./0018-hermes-como-fallback-do-pedido-por-passos.md) (o Hermes como fallback e destino do agente).
Substitui em parte a [ADR 0019](./0019-modo-modelo-no-chat.md): o modo modelo roda no worker, sobre o pi; o seletor, o
catálogo e a restrição ao dono continuam como estavam. Tem efeito sobre a
[ADR 0037](./0037-claude-code-da-assinatura-no-modo-modelo.md): o provedor `claude_code` roda no worker.

> **Nota (ADR 0045).** Toda execução pertence a uma **thread** e tem projeto (o padrão da pessoa quando o pedido não nomeia
> um). A tela de Execuções lista threads, não execuções; cada execução segue com o seu status e a thread mostra o da última.

## Contexto

A IA do produto tinha quatro caminhos, cada um com o seu armazenamento: o pedido por passos (JEV mais agentes pelo
OpenRouter), o Hermes (um agente externo, com memória própria), o modo modelo (três SDKs de provedor dentro da API) e a edição
por IA. Todos eram tarefas de agente em `app.db` mais uma fila `jobs` consumida na API (ADR 0013). Para o resto do produto
(a tela, o MCP, o Android, o desktop) eram quatro formas diferentes de "pedido", com onze status de agente (ADR 0023) e
entradas que só um tipo de cliente sabia ler.

## Decisão

1. **A unidade de trabalho de IA é a execução de agente** (`agent_run`, no `agents.db`, ADR 0039): um `kind`, um `payload`
   e o log das atualizações dela. O `kind` é a única chave do formato do payload: não há número de versão, uma forma nova
   ganha um `kind` novo. Cada `kind` tem o esquema (zod) em `packages/contracts/src/agent-runs/kinds.ts`, que é o acordo
   entre quem cria (a API, ou um relator de fora) e quem lê (o worker):
   - os que o worker executa: `general-agent`, `chat-turn`, `entity-edit`, `voice`, `food-generation`, `agent-file-edit`,
     `scheduled-run`, `transcription-format`;
   - os relatados de fora, sem handler: `deploy`, `save-content`, `transcription` e `local-chat-turn` (ADR 0043).
2. **Cinco status e uma fase.** `queued | running | succeeded | failed | cancelled`, e dentro deles uma `phase` de texto livre
   (`preparing`, `routing`, `waiting`, `awaiting_transcription`, `interrupted`, ...). Uma camada de leitura
   (`api-core/requests/compat/`, o arquivo `status-map.ts`) traduz status e fase para as cadeias que os clientes de
   `/api/requests*` sempre leram (`RequestStatus`: `queued | running | waiting | completed | failed | cancelled |
   interrupted`), de modo que a API de pedidos fica igual para web, Android, desktop e MCP.
3. **A atualização é o registro do que uma execução fez.** O log da execução (`agent_run_events`, tabela só do pacote, com
   `seq` que serve de cursor) é só de acréscimo, e cada linha tem um `type` do vocabulário
   `packages/contracts/src/agent-runs/updates.ts`: `run.queued`, `message`, `text`, `tool.started`, `tool.finished`,
   `run.resumed`, `run.finished`, mais `routing.decision`, `step.started`, `step.finished`, `entity.touched` (a entidade tocada,
   com o nome resolvido no `app.db` na leitura), `usage`, `progress`, `title`, `answered.by` e `voice.parsed`. O que
   antes eram as entradas de uma tarefa (mensagem, pensamento, rastro, resultado) são atualizações; o passo é um par
   `step.started` / `step.finished`, e não mais uma tarefa de agente ligada ao pedido.
   **A palavra para isso é "atualização"** (`AgentRunUpdate`, `/api/agent-runs/:id/updates`). "Evento" fica só dentro de
   `packages/agents` (o nome da tabela e do store), e o resto do código, dos contratos e da documentação operacional não a
   usa: `test/residuos` varre os runbooks e as pastas de código por ela. O fluxo do cliente é o mesmo de `GET /updates` mais
   um SSE (`GET /stream`), que fecha sozinho depois de `run.finished`.
4. **O destino de uma tarefa de agente é o agente geral do worker, não um agente externo.** O que a ADR 0018 mandava ao
   Hermes (o fallback do pedido por passos, o `fallback:`, toda tarefa de agente da ADR 0020) vai ao destino `agent` do turno
   (ADR 0041), um agente que o worker monta com **capabilities**: conjuntos de ferramentas que se acrescentam ao agente por
   perfil.
   - `domain-capability`: ler e escrever tarefas e artefatos (`list_tasks`, `list_artifacts`, `create_task`,
     `create_artifact`, `update_task`, `update_artifact`, `apply_changes`, o lote atômico com recorrências, projetos por
     nome e treinos). Nada apaga.
   - `web-access` (ler páginas) e `sub-agent` (uma pesquisa delegada, restrita ao `web-access`).
   - `conversation-actions` (pôr a conversa num projeto e mandá-la à revisão, ADR 0042), `scheduling` (criar tarefa agendada,
     ADR 0043) e `agent-files` (ler e editar os arquivos de skill e agente).
   Cada capability é uma pasta do worker e cada ferramenta de escrita é idempotente por `(runId, toolCallId)` (ADR 0039).
5. **O modo modelo é uma chamada do pi no worker** (`providers/pi.ts`). O provedor, o modelo e o esforço continuam a
   escolha do usuário, `modelOptions` e `selectionProblem` (o catálogo estático da Anthropic e da OpenAI, a lista pública do
   OpenRouter) vivem no subcaminho `@repo/agents/catalog`, que não carrega o pi e é o que a API usa para
   `GET /api/requests/model/options`. Do que a ADR 0019 decidiu, **continuam**: os comandos `/modelo`, `/claude`, `/openai`,
   `/openrouter` e `/app` (itens 1), o seletor no campo de digitar e a escolha por pedido (2), a rota `model` com `404` sem
   nenhuma chave e `400` para modelo fora da lista (3 e 4), a restrição ao dono enquanto as ferramentas da agenda estão
   ligadas (7) e a data e a hora junto da mensagem (8). **Saem**: o `ModelAgent` com três SDKs (5), a conexão da API com o
   MCP a cada turno (6: as ferramentas da agenda são a `domain-capability`, em processo; o MCP continua só para o
   `claude_code` e para clientes externos), a regra "repetir só antes de agir" (9: o job repete retomando a execução, e
   repetir uma ferramenta de escrita devolve a mesma linha) e o item 10 sobre a NetworkPolicy (ADR 0044).
6. **O `claude_code` roda no worker, pelo pacote `packages/claude-code`** (a ADR 0037 dizia "a API executa o `claude`").
   O pacote reúne o `ClaudeCodeAgent`, a sonda de `initialize` e o ambiente do processo filho; a API o usa para as opções do
   modelo e `/model/claude-code/commands`, o worker para o turno. Continua só para o dono da máquina e só quando o gate
   `BRAID_CLAUDE_CODE` e a chave de acesso do dono (`BRAID_OWNER_ACCESS_KEY`, ADR 0070) permitem; sem eles o turno falha sem repetir e o agente nunca é chamado.
7. **Editar um arquivo de skill ou agente é uma execução** (`agent-file-edit`, payload `{path, request}`): o pedido da tela
   (`POST /api/ai/config/edit-request`, ADR 0005, item 6) vira uma execução do modelo geral com a capability `agent-files`,
   que avalia o impacto antes de editar, só mexe no arquivo do `path`, confinado à pasta `AGENT_FILES_DIR`, e guarda o texto
   anterior em `.backups/` antes de gravar. A pasta é do pacote `packages/agent-files`, que a API (listar, ler, restaurar,
   reconciliar artefatos) e o worker compartilham.
8. **O Hermes sai e nada o substitui como serviço** (ADR 0044). A API não tem mais cliente de agente externo nem fila de
   jobs de IA própria: não há `JobsService`, e a tabela `jobs` do `app.db` some com a migration 0020 (S33).

## O que se perdeu em relação à ADR 0019 (aceito)

Ficam registrados porque quem lê a ADR 0019 vai procurá-los:

- Não há uma atualização de pensamento: o web não tem mais as entradas "Pensou" do raciocínio; o pi não as devolve num tipo
  que a execução grave.
- A recusa por política da Anthropic deixou de ter o fallback do servidor; a recusa agora é uma falha que o job pode repetir.
- A conversa anterior entra como texto numa mensagem de usuário (o `runAgent` não aceita mensagens iniciais): não é o histórico
  estruturado de antes, e o cache do prompt por `sessionId` (a conversa) e o raciocínio cifrado da OpenAI não foram
  verificados contra um provedor real.
- Os tokens de leitura e escrita de cache entram somados em `inputTokens`; não há contagem separada de chamadas.
- Não há mais o teto de 150 s por turno: só o lease e o cancelamento limitam.
- Perderam-se as ferramentas de agenda que só o MCP tinha para o modelo (`list_projects`, `create_project`,
  `expectedRevision`); as de agendar e de organizar a conversa voltaram como capabilities (`scheduling`, `conversation-actions`),
  e projeto por nome é parte do `apply_changes`.

## Alternativas rejeitadas

- **Manter o Hermes como destino do agente geral.** Era o item central da ADR 0018. Custava um serviço a mais (memória,
  automações, um volume e uma NetworkPolicy), uma resposta sem passos nem lote atômico e um cliente de runs que só o dono
  usava. O agente geral do worker tem as mesmas ferramentas da agenda, no mesmo banco, com atualizações que o produto lê.
- **Guardar atualizações como entradas de tarefa (ADR 0013).** Obrigava toda tela a distinguir pedido, passo e chat, e tirava
  do `agents.db` a ordem e o cursor que o stream precisa. Uma tabela de acréscimo por execução resolve as duas coisas.
- **Um status por fase (os onze da ADR 0023).** Os clientes não precisavam de onze estados na execução, só da cadeia do
  pedido; a fase livre mais um mapa de leitura evitou um CHECK que cada fluxo novo teria de mudar.
- **O worker chamando o MCP para as ferramentas da agenda.** O MCP age como um único dono; as capabilities agem como o
  usuário da execução e se testam sem rede.

## Consequências

- Clientes de `/api/requests*` não mudam de formato, mas dois comportamentos mudam e estão em
  `docs/runbook/agent-runs.md`: cancelar uma execução que roda é assíncrono (a resposta diz `requested` e o tempo de pior
  caso), e cancelar a geração de alimento é recusado com 409 (apague o artefato).
- Os testes de produto passam a falar com um modelo simulado a nível HTTP (`test/e2e/model-mocks.mjs`, `AGENT_SCRIPTS`) e o
  worker é um processo real nos testes de integração e de e2e.
- O worker precisa das credenciais que a API tinha para a IA: a chave do provedor do modelo padrão (`AGENT_LLM_PROVIDER`,
  `AGENT_LLM_MODEL`), `JEV_API_KEY`, `ANTHROPIC_API_KEY` (a formatação da transcrição) e, para o `claude_code`, as variáveis
  `MCP_*` e `BRAID_CLAUDE_*`. Sem o modelo, a execução falha com uma mensagem clara e sem repetir; não derruba a API.
- A edição de arquivos de agente depende de `AGENT_FILES_DIR` montada na API e no worker de produção e de o `backup.sh`
  levá-la, o que ainda não existe em produção (ADR 0005, Consequências): até lá cada `agent-file-edit` falha sem repetir.
