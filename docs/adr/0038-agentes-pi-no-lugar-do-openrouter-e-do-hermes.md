---
status: accepted
date: 2026-12-08
---

# Agentes pi no lugar do OpenRouter e do Hermes

> Este arquivo reúne as decisões da substituição dos agentes (spec #321). O título é provisório. Cada ticket acrescenta a
> sua seção; já estão aqui a do executor, dos perfis e da sessão (ticket #322, o primeiro agente: `entidades`) e a da
> ponte do WhatsApp (ticket #332). Quem juntar as seções, confira antes se outro ticket já criou o arquivo.

## Executor, perfis e sessão (ticket #322)

Troca o OpenRouter estruturado e o Hermes pelo pi embutido na API (spec #321; este é o primeiro agente, #322). O que
cada ADR anterior perde, e quando:

- [ADR 0005](./0005-skills-e-agentes-do-hermes-como-arquivos.md): **substituída.** Skills e agentes deixam de ser arquivos
  compartilhados com o Hermes e viram **perfis** em arquivo do próprio servidor; a sincronização com o Hermes sai na virada.
- [ADR 0013](./0013-ia-sem-tabelas-proprias-e-fila-unica.md): **alterada.** A sessão do agente mora em entradas da tarefa,
  sem tabela nova, e a regra "o texto do usuário só aparece em `message`, `thought` e `input`" ganha o quarto tipo,
  `session`. A fila única, os passos e as relações `creates`/`updates` continuam.
- [ADR 0018](./0018-hermes-como-fallback-do-pedido-por-passos.md): **substituída na virada.** O destino de toda tarefa de
  agente passa a ser o perfil `geral` do pi, no lugar do Hermes. Este ticket só liga o perfil `entidades`; com
  `AGENT_RUNTIME=hermes`, e para o que não cai em `entidades`, o Hermes segue como está.
- [ADR 0020](./0020-jev-com-tres-perguntas-e-agente-unico-de-escrita.md): **o item do Hermes e a forma do agente de
  escrita são substituídos.** Os agentes `entity` e `query` (resposta estruturada em JSON, com uma consulta pedida e uma
  segunda chamada) dão lugar ao perfil `entidades`, que grava por uma ferramenta. As três perguntas do JEV, a lista curta
  e as decisões 4 a 6 (lote único, quem liga é o agente) continuam valendo.

### Contexto

Hoje o pedido de chat passa pelo JEV e cai em um agente de resposta estruturada: uma chamada ao modelo devolve o JSON
do que criar ou alterar, mais, quando falta o id de um alvo, uma consulta pedida e uma segunda chamada. O que o agente não
resolve nessas duas rodadas vai ao Hermes, um processo à parte, com ferramentas pelo MCP. São dois mundos com formas
diferentes de errar, e nenhum dos dois dá ao agente um laço de ferramentas dentro da API, com os casos de uso da própria
aplicação.

### Decisão

1. **O pi (`@earendil-works/pi-coding-agent`) roda embutido na API**, por `import()` dinâmico (a API é CommonJS e o SDK só
   existe como módulo ES). Cada turno cria um `AgentSession` com `noTools: "all"` e só as ferramentas do perfil, um
   `ResourceLoader` próprio (nenhuma extensão, skill, prompt ou `AGENTS.md` descoberto no disco) e configurações em
   memória. Nenhuma ferramenta do pi (`read`, `bash`, `edit`...) existe para o agente.
2. **O executor é a única porta para o pi** (`AgentExecutor.run({ profile, owner, task, prompt, selection, signal,
   onTrace })`, implementado por `PiAgentExecutor`). Devolve a resposta, o que o agente tocou, o uso e o status. Os
   workers de turno e de execução dependem da interface, não do SDK.
3. **Perfil de agente em arquivo** (`apps/api/src/api-core/agents/profiles/<nome>.md`): frontmatter (nome, rótulo,
   ferramentas, skills, modelo e esforço padrão, tetos, quem usa) e, no corpo, as instruções. Um arquivo quebrado ou uma
   ferramenta fora do catálogo derruba a subida. O que muda a cada pedido (candidatos, projetos, data, hora e fuso) vai no
   prompt do turno, nunca no perfil.
4. **O catálogo de ferramentas** (`ToolCatalog`) define cada ferramenta uma vez, com o schema zod e o handler, e chama os
   casos de uso com a identidade do dono do pedido, sem HTTP nem MCP. O perfil `entidades` tem exatamente duas:
   - `query_entities`: um único `SELECT` sobre as linhas do dono, no `ScopedSqlQuery` de sempre (só leitura, linhas
     limitadas, cópia em memória do que a pessoa tem). Os ids que ela devolve passam a valer como alvo na sessão.
   - `apply_changes`: recebe o que o agente de escrita devolvia (criações, alterações e a ligação de cada artefato novo),
     valida e grava tudo numa transação (`EntityBatchWriter`): ou o lote inteiro entra, ou nada. Um erro de validação volta
     ao agente como resultado da ferramenta. Só aceita um `id` da lista de candidatos ou de uma `query_entities` da mesma
     sessão, e liga cada entidade tocada ao passo (`creates`, `updates`). O agente de escrita dos passos e a ferramenta
     compartilham o mesmo aplicador (`EntityChangeApplier`).
5. **A sessão do pi mora em entradas `session` da tarefa dona da conversa**, uma por entrada do pi, só acrescentadas e
   nunca alteradas, gravadas quando o pi as finaliza e reconstruídas num `SessionManager` em memória na carga. A migração
   0020 acrescenta o tipo ao `CHECK`. As telas e o redator de rastro não leem `session` (`entriesOf` as filtra) e elas não
   levam `turnId`. Uma sessão por conversa: cada turno cria um `AgentSession` novo com as ferramentas do perfil do turno e o
   histórico inteiro.
6. **O turno roda como um passo**, com o nome do perfil em `agent` (`entidades`); o passo e o turno carregam `agent` no
   contrato compartilhado. A prévia das entidades e a finalização seguem como estão (as ferramentas de escrita ligam as
   entidades ao passo, e a finalização as conclui). A resposta em texto do agente vira a mensagem do turno.
7. **A escolha da pessoa vale para a sessão**: provedor, modelo e esforço viram o `model` e o `thinkingLevel`; sem
   escolha, vale o padrão do perfil. Um modelo fora do catálogo do pi usa os parâmetros de outro modelo do mesmo provedor.
   Sem chave do provedor, o passo falha como `unavailable`, como hoje.
8. **Tetos por perfil.** Idas ao modelo, tempo e custo. Passou do teto, o passo falha com o motivo no código
   (`agent_model_calls`, `agent_timeout`, `agent_cost`) e a execução para; nunca cai para o agente `geral`. O teto de
   idas do `entidades` é **6, provisório**: ainda não foi medido com frases reais (precisa de chaves e do modelo de
   verdade). Os testes automáticos usam o provedor roteirizado do pi; o número se confirma na primeira rodada com o modelo.
9. **`AGENT_RUNTIME=pi|hermes`** escolhe o caminho. Sem valor, `pi` só com `NODE_ENV=development` (o `pnpm dev` e as
   worktrees) e `hermes` no resto (produção e testes), até a virada. Com `hermes`, nada muda: os pedidos `query` e `write` seguem para os agentes `query` e `entity`.

### Alternativas rejeitadas

- **Manter o JSON estruturado e acrescentar mais uma rodada.** Dobra o número de chamadas e não dá ao agente o laço de
  ferramentas que as perguntas de consulta e as alterações com id precisam.
- **Guardar a sessão do pi em arquivo (o formato `.jsonl` dele).** Cria uma segunda fonte de verdade fora do SQLite e do
  backup; as entradas da tarefa já têm dono, ordem e retenção.
- **Ferramentas do pi (`read`, `bash`) com sandbox.** O perfil não precisa de disco nem de shell, e cada ferramenta a
  mais é superfície de ataque para um pedido de chat.

### Consequências

- O pi e o `pi-ai` entram como dependências exatas (1.8.0). O lockfile move o `undici` de 8.11.2 para 8.12.4, porque o pi
  fixa essa versão e o `openai` aceita `>=5 <9`; o `openai` continua na 7.59.0.
- O Hermes continua existindo para o fallback e para quem ficar em `AGENT_RUNTIME=hermes`; a ADR 0018 só muda quando a
  virada acontecer.
- Os próximos perfis (refeições, e-mail, WhatsApp, geral) usam o mesmo executor, catálogo e armazém de sessão; só trazem
  arquivo de perfil, ferramentas novas e o despacho.
- Uma execução que cai no meio deixa as entradas já finalizadas na sessão (o pi só grava o que terminou); o turno seguinte
  segue dali.

## Ponte do WhatsApp

### Contexto

O agente de WhatsApp (ticket #333) precisa ler as conversas que chegam ao WhatsApp do dono. O Hermes já faz isso com uma
conexão Baileys; os agentes pi passam a ter a deles. A ponte só lê: guarda o que recebe para a porta `WhatsAppReader` e nunca
envia, marca como lida nem muda presença.

O que o Hermes faz, visto na documentação dele e em `ops/production/hermes.yaml`:

- Um processo Node à parte (a ponte, na porta 3000 do loopback) que o gateway do Hermes inicia. A sessão fica em
  `~/.hermes/platforms/whatsapp/session`, com um token entre o gateway e a ponte.
- O pareamento é feito pelo terminal, com `hermes whatsapp`, que mostra o QR em texto. Desligado pelo celular (logout), é
  preciso parear de novo; o status 405 não é logout e se reconecta com espera de 3 s dobrando até 5 min.
- Não há política de retenção das mensagens (a mídia fica só na memória; guarda as últimas 1000 mensagens enviadas pelo
  próprio Hermes) e não há modo só de leitura documentado.

### Decisão

1. **Onde roda: dentro da API, ligada por `WHATSAPP_BRIDGE=on` (padrão: desligada).** A API é um pod só, em `Recreate`,
   com um escritor SQLite (ADR 0024), então nunca há duas instâncias ao mesmo tempo. Mesmo assim, uma linha de contrato
   (`whatsapp_bridge`: dono da conexão, validade de 60 s, renovada a cada 20 s) garante "uma conexão por ambiente": quem não
   consegue a posse não conecta e o estado diz `other_instance`. A conexão sobe por último e sem segurar a subida, e cai
   primeiro no encerramento. Cada banco de worktree que ligar a ponte é mais um aparelho conectado no celular (o WhatsApp
   limita os aparelhos): em desenvolvimento ela fica desligada.
2. **Estado: `connected`, `disconnected` ou `awaiting_qr`**, com o desde quando e o motivo (`logged_out`,
   `connection_lost`, `other_instance`). Reconexão com espera de 3 s dobrando até 5 min, zerada ao abrir. Um QR que expira
   sem queda anterior não é queda. Eventos de um soquete antigo são ignorados.
3. **A sessão fica na tabela `whatsapp_auth` do `api.sqlite`**, em chave e valor com o `BufferJSON` da Baileys, no volume
   que o `backup.sh` já cobre. Não usamos `useMultiFileAuthState` (a própria Baileys o marca como inadequado para
   produção). Um registro corrompido é erro, não uma sessão nova calada. A sessão é um segredo: quem lê o banco pode agir
   como o aparelho pareado.
4. **Retenção: `WHATSAPP_RETENTION_DAYS`, padrão 7 (de 1 a 30), só texto.** Mídia vira marca (`[imagem]`, `[áudio]`...).
   A poda roda na subida e a cada hora; mensagens mais velhas que o corte nem são guardadas (o histórico que o WhatsApp
   entrega no pareamento é filtrado pelo mesmo corte).
5. **Pareamento pelo app:** `GET /api/ai/whatsapp` (estado e, só quando pede o QR, o desenho em SVG) e
   `POST /api/ai/whatsapp/pairing` (apaga a sessão local e pede QR novo), as duas só para o dono
   (`AGENT_OWNER_USER_ID`; os outros recebem 403 e nunca o QR). O QR é desenhado no servidor, para o segredo do pareamento
   não depender de biblioteca no navegador. No web, o cartão "Ponte do WhatsApp" fica nas Configurações. O pareamento
   sobrevive a reinício e deploy porque a sessão está no banco.
6. **Aviso de queda:** uma tarefa para o dono (`AGENT_OWNER_USER_ID`) com lembrete (`notifyOffsetsMinutes [1]`, começo em
   1 minuto), criada na hora quando o celular desliga o aparelho, ou depois de 10 minutos de queda contínua. Um aviso por
   queda, guardado em `whatsapp_bridge.alert_open` (reiniciar a API no meio da queda não repete) e rearmado quando a conexão
   volta. Se criar a tarefa falha, tenta de novo a cada 5 minutos. A tarefa chega ao Android pelo lembrete que já existe.
7. **Nunca envia.** O soquete que o resto do código enxerga só tem `close()`. Um teste lê o código-fonte da fábrica e
   proíbe `sendMessage`, `relayMessage`, `sendPresenceUpdate`, `presenceSubscribe`, `readMessages`, `sendReceipt(s)`,
   `chatModify`, `updateBlockStatus` e `logout`; a conexão sobe com `markOnlineOnConnect: false` e
   `syncFullHistory: false`. Como a ponte não chama `logout`, o aparelho antigo continua na lista de aparelhos conectados do
   celular depois de "parear de novo" até o dono removê-lo.

### Interface para o ticket #333

`WhatsAppReader` (`apps/api/src/api-core/whatsapp/whatsapp-reader.ts`), exposta em `ApiRuntime.whatsAppReader`:

- `listChats({ since?, limit? })`: conversas com mensagem, da mais recente (padrão 100, máximo 200), cada uma com `id`,
  `name`, `kind` (`direct` ou `group`), `lastMessageAt`, `messageCount` e `link` (`https://wa.me/<número>` só em conversas
  diretas).
- `readChat({ chatId, since?, limit? })`: a conversa e as mensagens em ordem cronológica (padrão 200, máximo 500), ou
  `undefined` se não existe.

O leitor sempre existe (a ponte desligada só deixa o banco vazio). O teste do contrato do leitor é compartilhado
(`testing/whatsapp-reader.contract.ts`) e roda no fake em memória (`InMemoryWhatsAppStore`) e no SQLite.

### Consequências

- Risco de banimento: a Baileys é um protocolo não oficial. A ponte lê e nunca envia, o que reduz o risco e não o elimina.
- O limite de memória da API (768Mi) pode ficar apertado com a Baileys; observe antes de ligar em produção.
- A migração `0019_ponte_do_whatsapp.sql` e a variável `AGENT_OWNER_USER_ID` podem colidir com as de outros tickets da
  spec #321 (variáveis do #324): renumere e junte ao integrar. A do ticket #322 (entradas `session`) já ficou em
  `0020_entrada_de_sessao.sql`.
- Android: a tela de pareamento é só do web (`docs/mobile-parity.md`). O celular não lê o QR dele mesmo; o aviso de queda
  chega ao Android como tarefa com lembrete. Um código de pareamento (`requestPairingCode`) é o seguimento possível.
- Ligar em produção exige parear uma vez pelo app; nada disso foi feito com um WhatsApp real neste ticket.

## Agente geral no lugar do Hermes (ticket #324)

### Decisão

1. **Perfil `geral`** (`api-core/agents/profiles/geral.md`, `users: all`): o que o Hermes fazia, como um passo do pedido.
   A rota do pedido continua `steps`; o agente do passo (e o campo `agent` do DTO) é `geral`. Não há valor novo de rota
   nem migração. O fallback do JEV (nenhum `yes`, incerteza, mais de um `yes`, JEV fora), o prefixo `fallback:`, o `/hermes`
   (`POST /api/requests/hermes`) e a tarefa de agente vão a esse passo (`RequestDispatcher` com `generalProfile`;
   `startHermes` entra por `forceFallback`). A conversa continua uma só: o histórico é o da sessão do pi, então o
   `geral` enxerga e altera o que o `entidades` fez no turno anterior, e o contrário.
2. **Ferramentas do `geral`**: `query_entities` e `apply_changes` (as do #322, com prévia no turno), a leitura ampla
   (`get_task`, `get_artifact`, `get_recurrence`, `list_agenda_tasks`, `list_tracked_tasks`, `list_artifacts`,
   `list_recurrences`, `list_projects`, `search_places`: `agenda-read.tools.ts`), as escritas próprias que ligam o que
   gravam ao passo (`save_workout`, `save_sleep_night`, `save_whatsapp_summary`, `create_scheduled_task`: `agenda-writes.tools.ts`),
   as da conversa (`set_conversation_project`, `send_conversation_to_review`) e os arquivos de perfil e de skill
   (`read_agent_file`, `write_agent_file`). Tudo chama os mesmos casos de uso das rotas HTTP, com a identidade do dono do
   pedido; `server/agenda-ports.ts` liga as ferramentas a eles.
3. **Só o dono**: `AgentTool.ownerOnly` e `PiAgentExecutor({ ownerUserId })` (`AGENT_OWNER_USER_ID`). As ferramentas de
   arquivo só entram na sessão do dono, e só leem e gravam `hermes/agents/*.md` e `hermes/skills/<skill>/SKILL.md` (o
   texto anterior vai para backup). O pedido de alteração de skill (`request-agent-file-edit`) vira um turno do `geral`.
4. **Um lote não fecha o job**: o agente grava vários lotes por execução, então `completeCurrentJob` só confere o lease
   quando a ferramenta roda (`keepOpen`); o job fecha quando o passo termina.
5. **Rastro**: cada ferramenta que terminou e cada compactação do histórico viram entradas `trace` do passo
   (`StepEvent`, `RequestStore.recordStepEvent`) e aparecem na aba "Processo" como entradas `tool`.
6. **Skill `registro-na-agenda`**: o formato do `apply_changes`, copiado do `entidades` sem a regra de nunca perguntar (o
   `geral` pode perguntar). Duplicação deliberada para não mexer no `entidades`; um seguimento pode extraí-la para um só
   arquivo.

### Interface para os tickets #325, #330 e #333

- `AgentTool.ownerOnly` + `PiAgentExecutor({ ownerUserId })`: ferramentas só do dono.
- `AgendaReaders`/`AgendaWriters` (`agenda-read.tools.ts`, `agenda-writes.tools.ts`), `agendaReaders(use)`/`agendaWriters(use)`
  e `AgendaUseCases` (`server/agenda-ports.ts`); `AgentTask.turnId` e `AgentTask.scheduledRun` (uma execução agendada
  não cria outra tarefa agendada).
- `PROFILE_STEP_AGENTS` inclui `geral`; o #325 reaproveita o perfil com `request.model`.
- O #328 é dono de idempotência por chamada, retomada e lease; `web_search`/`fetch_page` são do #323.

### Consequências

- Um rodízio `save_*` repetido (retry do job) grava de novo: a idempotência por chamada é do #328.
- Fora do dono, o `geral` não edita perfis nem skills; o pedido de alteração de skill de outra pessoa responde que não pode.
