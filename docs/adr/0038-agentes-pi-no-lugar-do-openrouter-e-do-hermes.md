---
status: accepted
date: 2026-12-08
---

# Agentes pi no lugar do OpenRouter e do Hermes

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
   worktrees) e `hermes` no resto (produção e testes), até a virada. Com `hermes`, o despacho não muda: os pedidos `query` e `write` seguem para os agentes `query` e `entity` e o resto, para o Hermes. A única exceção é o modo modelo, que roda no `geral` em qualquer runtime (ticket #325).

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
- A migração é `0019_ponte_do_whatsapp.sql`; a das entradas `session` (ticket #322) é `0020_entrada_de_sessao.sql`.
- Android: a tela de pareamento é só do web (`docs/mobile-parity.md`). O celular não lê o QR dele mesmo; o aviso de queda
  chega ao Android como tarefa com lembrete. Um código de pareamento (`requestPairingCode`) é o seguimento possível.
- Ligar em produção exige parear uma vez pelo app; nada disso foi feito com um WhatsApp real neste ticket.

## Tarefas longas, retomada e perfil na tarefa agendada (ticket #328)

Altera a [ADR 0036](./0036-tarefa-agendada-e-execucao-agendada.md) e a regra do Hermes "não repete depois de agir", só para a execução que roda
num perfil. O resto da 0036 (horários, tentativas, teto de ativas) continua.

### Decisão

1. **A tarefa agendada aponta para um perfil** (campo opcional `agent`, em `data` da tarefa agendada). A criação e a edição por
   inteiro o aceitam (a edição que não o manda o apaga; a de só o agendamento o mantém), o detalhe o devolve, e o MCP
   `create_scheduled_task` o repassa. Só vale um perfil que o ambiente roda: um perfil que ainda não é passo
   (`PROFILE_STEP_AGENTS`) ou o Hermes no lugar (`AGENT_RUNTIME=hermes`) recusam na criação (400). A execução leva o `agent` e
   o id da tarefa agendada (`scheduledTaskId`) para o seu próprio `data`: o que muda na tarefa depois não muda a execução em
   curso.
2. **A execução com `agent` não consulta o JEV**: o despacho cria direto o passo do perfil (com a lista curta), antes até do
   `fallback:` da instrução. Se o ambiente deixou de rodar o perfil depois da criação, a execução falha como `unavailable`; ela
   nunca cai no despacho de sempre.
3. **A sessão do pi mora na tarefa agendada** (entradas `session`, ADR 0038 acima): `task.id` do executor é a tarefa agendada
   quando o pedido é uma execução (`scheduledTaskId`), a conversa nos demais casos. A execução de hoje vê o que a de ontem fez.
4. **Lease e dono do job.** O job do passo renova o lease (heartbeat da `JobsService`, a cada um terço dele). O lote de
   `apply_changes` encerra o job na mesma transação (`completeCurrentJob`), como sempre; o que muda é quem checa: as
   ferramentas de escrita só gravam enquanto o job ainda é do worker (`holdsCurrentJob`), e o executor, depois da sessão,
   confere o mesmo. Perdido o lease (outro worker pegou o job), a sessão é abortada, nada mais é gravado e o executor lança
   `RetryableJobError`: o job volta à fila e a retomada (item 6) segue dali, sem passo vermelho nem resposta duplicada.
5. **Tetos de tempo por perfil.** O frontmatter ganha `scheduledTimeoutMs` (opcional; sem ele vale o `timeoutMs`). O turno de
   chat usa `timeoutMs` (150 s no `entidades`); a execução agendada, `scheduledTimeoutMs` (30 min nos perfis `email` e
   `whatsapp`, que os tickets deles declaram). Passou do teto, a sessão é abortada e o passo falha com `agent_timeout`.
6. **Retomada.** O job que volta da fila (o worker morreu e o lease venceu) acha o passo já `running`: o worker marca
   `resume` e manda um prompt de continuação (o que já foi feito está na sessão; não repita; o pedido original vai junto, caso
   a primeira mensagem não tenha chegado a ser guardada). O teto da retomada desconta o que a anterior gastou desde o início do
   passo. Isto substitui "não repete depois de agir": para a execução num perfil, `acted` não bloqueia mais a nova tentativa da
   tarefa agendada (`settleScheduledTask`), porque a sessão mostra ao agente o que já foi gravado.
7. **Chave de idempotência.** Toda ferramenta de escrita (`writes: true`) tem uma chave derivada do **passo** e do id da chamada
   do pi (`toolCallKey`: `<passoId>:<toolCallId>`). A sessão atravessa execuções e turnos, então a chave não é da sessão: o id
   de uma chamada só vale dentro da execução em que o pi o deu. O resultado da chamada que gravou fica no livro
   (`AgentToolLedger`, uma entrada `result` do passo com `type: "tool_call"`, sem migração), escrita **na mesma transação** da
   escrita (`context.idempotency.record(tx, ...)` no `afterWrite`). O executor consulta o livro antes de chamar a ferramenta: a
   repetição devolve o mesmo resultado e não grava. A ferramenta que não grava na mesma transação tem o resultado gravado a
   parte pelo executor.
8. **A chamada que ficou sem resultado na sessão.** Sem o resultado, o pi o trataria como "No result provided" e o modelo
   poderia pedir a escrita de novo com outro id, que a chave não reconhece. Por isso, na retomada, o executor repete antes do
   prompt a última chamada pendente da sessão com o id e os argumentos originais: a que já gravou volta do livro, a que não
   chegou a gravar grava agora, e o resultado entra na sessão. É o que fecha o caso "o worker caiu entre gravar e guardar".

### Consequências

- Uma execução agendada que estoura o teto sem agir é tentada de novo (até 4 vezes, `SCHEDULED_RUN_MAX_ATTEMPTS`), cada vez
  com o teto cheio e a mesma sessão. Se isso pesar com 30 min por tentativa, o `agent_timeout` pode sair das tentativas.
- O modelo que repete uma escrita com outro id, sem ter visto o resultado, não é impedido pela chave. O prompt de continuação
  manda conferir com `query_entities`, e o passo 8 evita o caso comum (a chamada interrompida).
- A sessão da tarefa agendada só cresce; a compactação do pi (ligada) a segura. Excluir a tarefa agendada leva a sessão.
- Android: o campo `agent` na criação e no detalhe da tarefa agendada não tem tela ainda (ticket de interface do web e do
  Android); o campo é opcional e ignorado pelos clientes de hoje.

## Agente de refeições e busca na internet (ticket #323)

### Decisão

1. **Perfil `refeicoes`** (`profiles/refeicoes.md`): exatamente quatro ferramentas, `query_entities`, `apply_changes`,
   `web_search` e `fetch_page`, para todos os usuários. Roda como passo (`agent: refeicoes`), com a lista curta no
   primeiro prompt, como o `entidades`. Tetos provisórios: 10 idas ao modelo (a busca pede mais que as 6 do `entidades`),
   180 s, US$ 0,50; nenhum foi medido com o modelo de verdade.
2. **JEV: pergunta `meal`** (registrar o que comeu, ou perguntar calorias, nutrientes ou receita de um alimento). Só é
   perguntada com os perfis pi ligados (`mealProfile`, junto com `entityProfile`): com `AGENT_RUNTIME=hermes` o JEV segue
   com as perguntas de antes. As três perguntas respondem `yes` para "comi 200g de macarrão" (`meal`, `write`, e `query`
   para "quantas calorias comi hoje?"), e a regra de um `yes` só mandaria tudo ao Hermes. Por isso a regra é por código,
   não por redação da pergunta: um `meal` certo (acima do limiar) vence um `yes` de `query` e de `write`, porque o
   `refeicoes` tem as ferramentas das duas; qualquer outro `yes` junto com ele (`config`, `schedule`, conversa) deixa o
   destino em dúvida e o pedido vai ao Hermes. Um `meal` abaixo do limiar nunca é o destino.
3. **Limiar: continua 0,7, medição pendente.** O ticket pede medir a pergunta nova com frases reais antes de fixar o
   limiar. A pergunta foi escrita sem `JEV_API_KEY` à mão, então nenhuma frase foi enviada ao JEV. O 0,7 é o de hoje, medido na ADR 0020 para as outras perguntas; **vale só
   até alguém rodar o conjunto de frases com a chave** (≈30 frases: refeições, perguntas de calorias e receita, e frases
   que não são de comida, como "almoço com a Ana às 12h30", "corri 5km", "todo dia me manda uma receita"), e anotar aqui o
   `yes` errado mais forte e o `yes` certo mais fraco.
4. **Porta `WebSearch`** (`api-core/agents/web/web-search.ts`): `search({ query, maxResults })` e `fetchPage({ url })`. O
   catálogo tem `web_search` e `fetch_page` (`tools/web.tool.ts`), prontas para qualquer perfil que as liste (o `geral`, no
   #324). `web_search` devolve até 5 resultados (título, endereço, trecho de até 600 caracteres). `fetch_page` devolve o
   markdown cortado em 12 000 caracteres (com aviso de corte) e só aceita `http` e `https` de servidores públicos: recusa
   credenciais no endereço, `localhost`, nomes sem ponto e sufixos internos (`.local`, `.internal`...), IPv4 loopback,
   privado, link-local (inclusive `169.254.169.254`), CGNAT e reservado (as formas `127.1`, `0x7f.0.0.1` e um número só
   chegam normalizadas pela `URL`), e IPv6 loopback, local único, link-local, multicast e IPv4 mapeado. Uma falha da busca ou
   a falta da chave volta ao agente como resultado de erro legível, e ele responde "sem fonte, estimativa"; nada derruba a
   subida do servidor.
5. **Provedor de busca: Tavily** (`infrastructure/web-search/tavily-web-search.ts`; chave `TAVILY_API_KEY`, opcional em
   `config/env.ts` e no `.env.example`). Escolhido pela simplicidade: uma chamada HTTP com a chave no cabeçalho
   (`POST /search`, resultados com título, endereço e trecho) e `POST /extract` com `format: markdown`, que devolve a
   página já em markdown. Isso evita uma dependência de HTML para markdown e faz a leitura da página do lado do provedor, sem tocar a rede deste servidor (sem DNS para validar nem
   redirecionamento para seguir: o SSRF contra a rede interna fica fora do alcance). A validação do endereço roda antes de
   sair daqui, como defesa em profundidade. **O adaptador foi escrito sem chave, pela
   documentação do Tavily e testado só com um `fetch` falso; ainda não falou com o serviço de verdade.**
   Para ligar: criar o campo `TAVILY_API_KEY` no item `env.local` do cofre `lifecomposure` e só então acrescentar a linha
   em `env.tmpl` (`op inject` falha numa referência que não existe).
6. **Fontes na resposta.** Duas camadas: as instruções do perfil mandam fechar a resposta com `Fonte: título — endereço`
   para cada página de onde saiu um número, e o servidor garante o piso: toda página lida por `fetch_page` (`state.cite`) e
   que a resposta não cita é acrescentada ao fim como `Fonte: <endereço>` (`AgentRunResult.sources`, aplicado pelo
   `RequestProfileWorker`). Um número tirado só do trecho de uma busca depende das instruções.
7. **A refeição nasce no mesmo `apply_changes`**: tarefa `meal` com o alimento ligado (a regra de sempre do
   `stageNewTasks`). O alimento nasce pendente e o job de geração o calcula; o texto `foods` que o agente escreveu leva a
   quantidade e os números que ele achou. Isso quer dizer que **o perfil roda duas vezes** numa refeição do chat: o turno
   (que busca e registra) e a geração do alimento (que estima os itens e a receita, e pode buscar de novo). É aceito porque
   mantém o alimento do chat e o do formulário no mesmo caminho e os números do servidor continuam sendo calculados dos
   itens, nunca escritos pelo modelo; a alternativa (o agente entregar os itens prontos ao `apply_changes`) é uma mudança
   de contrato que fica para depois.
8. **Geração do alimento e `food-edit` pelo perfil** (`infrastructure/pi/pi-food-parsing.gateway.ts`): com
   `AGENT_RUNTIME=pi`, o `GenerateFoodUseCase` (refeição do chat e do formulário) e o `food-edit` usam um
   `FoodParsingGateway` que roda o perfil `refeicoes` numa execução avulsa (`ephemeral`: sem passo, sem histórico, nada
   gravado na sessão; o `apply_changes` é recusado por falta de passo) e valida o JSON da resposta com as regras de
   sempre (`parseFoodItem`, `toFoodRecipe`). Uma resposta fora do formato falha a geração (o job tenta de novo e, esgotado,
   o alimento vira `failed`), nunca grava números inventados. `parseFood` ganhou `userId` opcional (o dono da execução).
   Com `hermes`, o gateway do OpenRouter segue como está.

### Consequências

- Uma refeição do chat custa dois usos do `refeicoes`; se o custo pesar, o caminho é o item 7.
- `TAVILY_API_KEY` ausente: o chat de refeições e a geração do alimento seguem, sem fonte (a estimativa vem do que o
  modelo sabe) e a resposta diz isso.
- O `food-edit` continua usando o agente estruturado de edição (`food_edit`) para decidir o que muda; só a reestimativa passa
  pelo perfil.
- Fica pendente: a medição do `meal` (item 3) e a primeira chamada real ao Tavily (item 5).

## Chamadas estruturadas pela camada de provedores do pi (ticket #327)

### Decisão

As chamadas de uma resposta só (título da conversa, explicação de falha, comando de voz, `task-edit`, `artifact-edit`,
`sleep-edit`, `training-edit`, `food-edit`/geração do alimento e a formatação da transcrição) deixam o `fetch` e os
clientes de cada provedor e passam pelo `pi-ai`. A porta `StructuredCompletionGateway` não mudou; quem a atende agora é
um só, o `PiStructuredCompletionGateway` (`infrastructure/pi/`), em cima da mesma camada (`PiModels`, o runtime de
modelos do pi) que o `PiAgentExecutor` usa; cada um cria o seu runtime.

- **Mesmo contrato.** Schema, modelo fixo do servidor (`OPENROUTER_PROCESS_MODEL ?? OPENROUTER_MODEL`) ou a escolha da
  pessoa, esforço e orçamento de tempo valem como antes: a primeira tentativa leva 60% do orçamento (ou `attemptMs`) e,
  se travar, a segunda leva o que sobrou; falha do provedor não é refeita aqui, e o status (429/5xx) segue na
  `FastStageError` para a fila. `maxRetries: 0` no pi, para ele não refazer sozinho.
- **O que o pi não tem como parâmetro entra pelo `onPayload`:** `response_format` (`json_schema`, sem o modo estrito) no
  chat completions do OpenRouter, `provider.sort: latency`, `text.format` na Responses da OpenAI e, com `strictSchema`,
  `output_config.format` na Anthropic. Onde o provedor não prende o formato (modelo escolhido no OpenRouter, Anthropic
  sem `strictSchema`), o schema vai por escrito no prompt (`withSchemaInstruction`) e a resposta é lida com `jsonReply`.
- **Modelo fora do catálogo do pi** (um modelo novo, o do e2e) usa o formato de chat completions de outro modelo do
  OpenRouter (`resolveModel`). O primeiro modelo do catálogo do OpenRouter fala a API da Anthropic, não essa.
- **Saem** `OpenRouterStructuredCompletionGateway`, `SelectedModelCompletionGateway`, os gateways estruturados da
  Anthropic e da OpenAI, `OpenRouterFoodParsingGateway` e `OpenRouterTaskCommandParsingGateway`. A estimativa do
  alimento no runtime `hermes` e o comando de voz são `StructuredFoodParsingGateway` e
  `StructuredTaskCommandParsingGateway`, chamadas estruturadas com o mesmo prompt e as mesmas validações. Ninguém mais
  chama o OpenRouter direto, a não ser o catálogo de modelos (`model-catalog.ts`) e, até o ticket #325, o modo modelo.
- **Testes.** `PiScriptedStructuredGateway` (kit de pedidos) passa pelo gateway de verdade e por um provedor roteirizado
  dentro do pi (`ScriptedPiProvider.respond`, que responde pelo schema pedido). Os testes unitários dos workers seguem com
  o `ScriptedStructuredGateway` na porta, que também injeta o erro tipado do passo. O e2e e o kit de integração da tarefa
  agendada respondem ao OpenRouter em stream (SSE), que é como o pi o chama.

### Consequências

- O comando de voz e a estimativa de alimento do runtime `hermes` passam a usar o modelo fixo dos passos
  (`OPENROUTER_PROCESS_MODEL`) quando ele existe, e têm orçamento de tempo (45 s e 60 s); antes não tinham.
- A formatação da transcrição continua pedindo o Haiku da Anthropic, agora pelo pi; sem `ANTHROPIC_API_KEY` o pedido
  termina `failed`, como antes. O modo estendido de fallback do servidor da Anthropic (beta) deixou de ser pedido nas
  chamadas estruturadas.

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
- O #328 é dono de idempotência por chamada, retomada e lease; `web_search`/`fetch_page` (#323) já estão no perfil `geral`.

### Consequências

- Um rodízio `save_*` repetido (retry do job) grava de novo: a idempotência por chamada é do #328.
- Fora do dono, o `geral` não edita perfis nem skills; o pedido de alteração de skill de outra pessoa responde que não pode.

## Modo modelo pelo agente geral (ticket #325)

### Decisão

1. **O modo modelo com `anthropic`, `openai` ou `openrouter` é o `geral` com a escolha da conversa.** `/modelo`, `/claude`,
   `/openai` e `/openrouter` continuam abrindo uma conversa de modo `model` (fixada no primeiro turno, como o provedor, o
   modelo e o esforço da ADR 0019). O `ModelTurnWorker` não fala mais com provedor nenhum: ele entrega o turno a um passo
   `geral` (`store.beginSteps`), que passa o turno para a rota `steps`; dali em diante é o `RequestProfileWorker` de sempre,
   com `request.model` como `selection`. O turno ganha a prévia do que gravou, o rastro do passo e a sessão do pi da conversa.
   O modo da conversa continua `model`: uma mensagem do assistente não continua uma conversa do modo modelo.
2. **O JEV `config` não muda de caminho.** Continua em `handToModel` com a escolha padrão do ambiente; o worker o entrega ao
   `geral` do mesmo jeito. O custo é um salto de job a mais, no caso raro.
3. **`claude_code` não muda** (ADR 0037): o worker o atende pelo SDK do Claude Code, com a mesma sessão, o mesmo dono e as
   mesmas recusas.
4. **Saem** o laço do `ModelAgent`, os clientes de provedor do modo modelo e o cliente do MCP da agenda dele. Ficam só os
   tipos que o Claude Code usa (`ModelReply`, `ModelRequestError`) e, até o #327, as constantes de esforço dos gateways
   estruturados. A regra de quem usa o modo modelo (`modelOwnerFor`, `modelAgendaOwner`, `configModelFor`, `modelModeEnabled`)
   fica como estava.

### Consequências

- **O modo modelo roda no `geral` em qualquer `AGENT_RUNTIME`**, inclusive `hermes` (o padrão de produção até o #334): o
  `ModelAgent` saiu, então o executor do pi e o worker de perfil existem sempre, e o `ModelTurnWorker` entrega o turno ao
  `geral` só exigindo a chave do provedor da escolha. Sem a chave o passo falha como `unavailable`. O que continua
  dependendo do runtime é o resto: com `hermes`, nenhum perfil novo é destino do despacho, `/hermes` segue na rota do
  Hermes e o alimento segue no gateway estruturado.
- O turno de modo modelo agora é `route: steps` com `agent: "geral"` (mesma forma do `/hermes` do #324): o web e o Android
  mostram o rótulo do agente, e não mais a marca do provedor.
- O histórico da conversa é a sessão do pi, e não mais as últimas 20 trocas em texto; o teto do turno é o do perfil (150 s).

## Perfil de e-mail e o resumo do dia (ticket #330)

1. **Porta `Mailbox`** (`api-core/email/mailbox.ts`: `search`, `get`, `downloadAttachment`), só leitura. O adaptador é
   `GmailMailbox` (`infrastructure/gmail`): `fetch` puro, só `GET`, escopo `gmail.readonly`, access token renovado do
   refresh token do dono. Credenciais em `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_REFRESH_TOKEN` (1Password); sem
   elas a caixa responde "não está ligada" e o agente segue. Os testes usam `InMemoryMailbox`
   (`api-core/email/testing`), injetada por `PiHooks.mailbox`.
2. **Ferramentas, todas `ownerOnly`** (`agents/tools/email.tools.ts`): `search_emails` (o servidor ordena por data, aplica
   `newerThanHours` sobre a data de cada e-mail e devolve o link do Gmail), `get_email` (corpo em texto, anexos só pelos
   dados), `download_attachment` (só nome, tipo, tamanho e `ref`; os bytes ficam em `AgentRunState.attachments`, nunca vão
   ao modelo) e `save_email_summary`.
3. **`save_email_summary` é do servidor, não do prompt.** `apply_changes` não escolhe o tipo do artefato nem uma chave do
   dia, e a idempotência por chamada (#328) não separa duas execuções. `SaveEmailSummaryUseCase` acha a tarefa "Ler
   e-mails do dia" da pessoa no dia (fuso das tarefas) e atualiza o resumo; sem ela, cria a tarefa (a fazer, média, 08:00
   às 08:30, tags `email` e `resumo`) com o artefato `email_summary` ligado numa transação só. O texto sem títulos `##`
   ("nenhum e-mail novo") nasce como `text`. O título "E-mail do dia D de mês de AAAA", as etiquetas e o horário são fixos:
   o chat e a tarefa agendada gravam a mesma coisa.
4. **Perfil `email`**: só do dono, `scheduledTimeoutMs: 1800000`, as ferramentas de e-mail, `apply_changes`, `query_entities`
   e a leitura ampla da agenda. `PROFILE_STEP_AGENTS` inclui `email`: a tarefa agendada aceita `agent: "email"`. O `geral`
   ganha as quatro ferramentas (só o dono as vê), e o JEV leva "resuma meus e-mails" ao `geral` (a pergunta `query` diz
   que e-mail de outro serviço é `no`).
5. **Interface para o #331**: `AgentRunState.attachments` e `parseAttachmentRef`/`attachmentRef` (`mailbox.ts`): `read_fit_file`
   recebe a `ref` de `download_attachment` e lê os bytes de `state.attachments` (ou baixa de novo pela `Mailbox` depois de
   uma retomada). O perfil `email` ganha `read_fit_file` e `save_workout` no #331 (a noite de sono fica só no `geral`).
6. Runbook: `docs/runbook/agentes-pi.md`. O prompt de hoje (`ops/hermes/cron/email-do-dia.md`) fica até o job do Hermes
   ser desligado.

## Treinos do relógio pelo `.fit` (ticket #331)

1. **A leitura do `.fit` é TypeScript na API**, com `@garmin/fitsdk` (o SDK oficial da Garmin: decodifica e também codifica, o que permite gerar `.fit` de teste). A licença dele é própria da Garmin (FIT Protocol License), não MIT, e não foi revisada por inteiro: leia `LICENSE.txt` do pacote antes de redistribuir o código. `api-core/fit/fit-workout.ts` porta `fit_to_braid.py` e `fit_summary.py` com as mesmas correções: números do topo da mensagem da sessão (não a média dos registros), cadência por perna (`total_cycles / (tempo/60) / avg_cadence < 1,5` diz que o arquivo conta passadas, e os passos dobram), `time_in_hr_zone` com seis posições, distância zero é treino livre, fuso pela diferença entre a hora do nome do arquivo e o início em UTC. Arquivo com mais de uma sessão, mais de 1000 voltas ou corrompido é recusado com o motivo, nunca cortado. Os scripts Python saem da skill `wearable-workout-data`, que passa a apontar para `read_fit_file`.
2. **`read_fit_file({ ref })`** lê os bytes de `AgentRunState.attachments` (ou baixa de novo pela `Mailbox` numa retomada) e devolve `workout` (os argumentos do `save_workout`, que o agente copia sem retocar) e `recordWindow`. O binário nunca volta ao modelo. É só do dono, como as ferramentas de e-mail.
3. **Um `.fit` já importado não vira outro treino**: a chave é o nome do arquivo (`sourceFile` do treino). `read_fit_file` consulta os treinos da pessoa e, achando o arquivo, devolve `alreadyImported` e NÃO devolve `workout`: o agente não tem o que gravar. A chave do `save_workout` continua sendo o início da sessão (o mesmo treino num arquivo de outro nome atualiza o mesmo artefato).
4. **Perfis**: `email` ganha `read_fit_file` e `save_workout`; o `geral` ganha `read_fit_file` (já tinha `download_attachment` e `save_workout`), para "importe meus treinos da semana" no chat. Ambos carregam a skill `treinos-do-relogio` (`profiles/skills/`).
5. **`save_sleep_night` fica só no `geral`**: a noite de sono vem do Zepp pela sincronização do Hermes (spec #197), não por e-mail; o e-mail do relógio traz só atividades. Quando a leitura do sono sair do Hermes, a fonte nova define onde a ferramenta entra.
6. **Fixture**: não há `.fit` real do relógio no repositório; `api-core/fit/testing/fit-fixture.ts` gera `.fit` SINTÉTICOS no formato do Zepp (passos em `total_cycles`, cadência por perna, seis zonas, hora local no nome). Nenhum arquivo real foi decodificado: campos de desenvolvedor, fabricante desconhecido e a expansão de `total_cycles` num `.fit` do Zepp de verdade ficam sem teste até haver um. Um arquivo real, quando houver, deve entrar nos testes ao lado deles.

## Perfil de WhatsApp e o resumo do dia (ticket #333)

1. **Ferramentas de leitura, todas `ownerOnly`** (`agents/tools/whatsapp.tools.ts`), só sobre a porta `WhatsAppReader`:
   `list_whatsapp_chats` (conversas do período, da mais recente, com o `link` `wa.me` das diretas) e `read_whatsapp_chat`
   (as mensagens, em ordem, com teto por mensagem). `sinceHours` conta a partir de `AgentTask.now`. Conversa que a ponte nunca
   guardou volta como erro da ferramenta, e o agente segue. Nenhuma ferramenta envia, responde ou apaga.
2. **`save_whatsapp_summary` passa a ser `ownerOnly`.** Ela já existia no `geral` (ADR acima); o resumo grava na Leitura
   diária do dia pela porta `DailyReadingGate`, como artefato `whatsapp_summary`, e salvar de novo no mesmo dia atualiza o
   mesmo resumo. Não precisou de caso de uso novo (diferente do e-mail, a Leitura diária já é uma por dia).
3. **Perfil `whatsapp`**: só do dono, `scheduledTimeoutMs: 1800000`, as duas leituras, `save_whatsapp_summary` e a leitura
   ampla da agenda; sem `apply_changes`. `PROFILE_STEP_AGENTS` inclui `whatsapp`: a tarefa agendada aceita `agent: "whatsapp"`.
   Outra conta recebe `forbidden` sem tocar a ponte nem o modelo. O `geral` do dono ganha as duas leituras; para as outras
   contas elas somem da sessão.
4. **Injeção nos testes**: `PiHooks.whatsAppReader` (o `InMemoryWhatsAppStore`, com `reset()` e os contadores `lists` e
   `reads`); em produção a leitura é a de `ApiRuntime.whatsAppReader`.
5. Runbook: `docs/runbook/agentes-pi.md`, seção "WhatsApp do dia". O job do Hermes fica até ser desligado.

## Correções da revisão da integração (spec #321)

Registro do que a revisão da `feat/agentes-pi` corrigiu e do que ela deixou aberto.

1. **Com `AGENT_RUNTIME=hermes`, nada do que funcionava na `main` quebra.** O runtime do pi é sempre montado (a execução
   agendada de perfil e o modo modelo dependem dele), mas o despacho, o parser de refeições e o roteamento do agente geral só
   mudam para o pi com `AGENT_RUNTIME=pi`; com `hermes`, o pedido segue para o Hermes e o modo modelo para o `ModelTurnWorker`
   de antes (`hermesViaGeneral`). A skill do Hermes de treinos do relógio (`wearable-workout-data`) volta a ser a da `main`
   até a virada (#334), porque `ops/production/sync-hermes-skills.sh` a manda ao Hermes.
2. **Textos do JEV mudaram, e a medição precisa ser refeita.** As perguntas `query`, `write` e a nova `meal` de
   `jev/dispatch.json` foram reescritas nesta spec. As 115 frases da ADR 0020 não estão no repositório e não foram repetidas:
   o limiar de 0,85 e o de 0,7 do `meal` valem **até alguém rodar de novo o conjunto de frases com a `JEV_API_KEY`**, nas três
   perguntas, e anotar aqui o `yes` errado mais forte e o `yes` certo mais fraco de cada uma.
3. **A tarefa agendada recusa no servidor o perfil só do dono para outra conta** (403, na criação e na edição): antes só a
   tela escondia a escolha, e a execução falhava depois, sem aviso.
4. **`query_entities` só ensina ids das colunas chamadas `id`.** Antes, qualquer texto devolvido (um nome, uma descrição)
   entrava em `knownIds` e valia como alvo do `apply_changes`. Um id de outra tabela segue exigindo uma coluna `id` no
   `SELECT`.
5. **Custo do turno.** O pi informa o custo de cada resposta do provedor; o passo do perfil passa a gravá-lo (`costUsd` no uso
   do passo, somado na tarefa) e o rastro mostra "Custo (USD)". Provedor que não informa custo deixa o passo sem o campo, e
   não com zero. O teto `maxCostUsd` do perfil continua checado pelo executor, como antes.
6. **`stepAgent: null`** (o despacho grava `null` quando o passo não é de perfil, e sempre sob `AGENT_RUNTIME=hermes`) nunca
   chega ao cartão: `toTaskCardDto` só põe `agent` quando o valor é um perfil, e o web e o Android seguem lendo `agent?`.
7. **Quem edita os perfis (história 51), não feito.** Deixar o dono editar o arquivo de um perfil pelo app pede decidir onde
   o arquivo mora em produção (a imagem é só leitura), como validar o frontmatter antes de gravar e o que acontece com a sessão
   de uma conversa em curso quando o perfil muda. Isso é desenho próprio, não correção; fica para um ticket, e os perfis
   continuam editáveis pelo repositório.

## Provedor OpenCode Go

### Decisão

1. **Mais um provedor na escolha de provedor, modelo e esforço: `opencode_go`.** No contrato (`modelProviderSchema`,
   `ModelProvider`) o id é `opencode_go`, em snake_case como o `claude_code`; no pi o provedor se chama `opencode-go` (catálogo
   em `pi-ai/dist/providers/data/opencode-go.json`). A tradução está num lugar só, `piProviderOf`
   (`infrastructure/pi/pi-model-runtime.ts`): o `resolveModel` (catálogo, também do gateway estruturado) e o
   `setRuntimeApiKey` do executor passam por ela. O resto do sistema só conhece o id do contrato, inclusive a chave
   (`keys.opencode_go`, de `providerKeys`).
2. **A chave é `OPENCODE_GO_API_KEY`**, passada ao pi por `setRuntimeApiKey`, e não a `OPENCODE_API_KEY` que o pi procuraria
   sozinho no ambiente (o teste de ponta a ponta confere com uma chave isca nessa variável). Opcional no escopo padrão do
   carregador do 1Password e no `api-runtime`: sem ela o provedor só não aparece no seletor.
3. **A lista do seletor é curta e fechada**, como a da Anthropic e a da OpenAI, e não lida do catálogo do pi: o catálogo
   mistura APIs (chat completions, Anthropic, Responses, Google), entradas de contribuidor e de classificador que o seletor
   não deve oferecer, e `selectionProblem` precisa de uma lista determinística. Ids: `deepseek-v4.1-flash` (padrão),
   `deepseek-v4-pro`, `glm-5.4`, `kimi-k3.1-pro`, `qwen4-max` e `minimax-m3.1-flash`. Um teste confere que cada id existe no
   catálogo do pi: um id que o pi não conhece cairia no molde `openai-completions` de outro modelo e iria ao endpoint errado
   sem aviso (o `qwen4-max`, por exemplo, é da API Anthropic do provedor).
4. **Ordem do seletor:** Anthropic, Claude (assinatura), OpenRouter, OpenCode Go e OpenAI. O padrão do ambiente não segue essa
   ordem: continua o primeiro ligado entre Anthropic, OpenAI, OpenRouter, OpenCode Go e, só quando é o único, o Claude Code.
   Mudar a ordem de exibição não troca o padrão de quem já usa o app (nem manda o pedido de configuração do JEV ao Claude Code).
5. O modo modelo com `opencode_go` roda o perfil `geral` no pi, como os outros provedores do pi; a assinatura de artefato
   (`artifactModelOf`) o aceita. Web e Android têm a marca própria (uma moldura com a seta de "ir", sem o logotipo de ninguém),
   o aviso "O OpenCode Go não está ligado neste ambiente." e o rodapé "… · opencode go". Não há comando `/opencode`: o
   `claude_code` também não tem, e `/modelo` com o seletor cobre.

### Consequências

- A chave do provedor mora no 1Password, no item da API, como `OPENCODE_GO_API_KEY` (ver o runbook dos agentes pi).
- Um modelo do catálogo do pi que a lista não traz não é oferecido; para acrescentar um, ponha o id na lista e rode o teste.
