---
status: accepted
date: 2026-12-08
---

# Os agentes do chat rodam em sessões do pi, com perfis em arquivo e a sessão em entradas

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

## Contexto

Hoje o pedido de chat passa pelo JEV e cai em um agente de resposta estruturada: uma chamada ao modelo devolve o JSON
do que criar ou alterar, mais, quando falta o id de um alvo, uma consulta pedida e uma segunda chamada. O que o agente não
resolve nessas duas rodadas vai ao Hermes, um processo à parte, com ferramentas pelo MCP. São dois mundos com formas
diferentes de errar, e nenhum dos dois dá ao agente um laço de ferramentas dentro da API, com os casos de uso da própria
aplicação.

## Decisão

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
   0019 acrescenta o tipo ao `CHECK`. As telas e o redator de rastro não leem `session` (`entriesOf` as filtra) e elas não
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

## Alternativas rejeitadas

- **Manter o JSON estruturado e acrescentar mais uma rodada.** Dobra o número de chamadas e não dá ao agente o laço de
  ferramentas que as perguntas de consulta e as alterações com id precisam.
- **Guardar a sessão do pi em arquivo (o formato `.jsonl` dele).** Cria uma segunda fonte de verdade fora do SQLite e do
  backup; as entradas da tarefa já têm dono, ordem e retenção.
- **Ferramentas do pi (`read`, `bash`) com sandbox.** O perfil não precisa de disco nem de shell, e cada ferramenta a
  mais é superfície de ataque para um pedido de chat.

## Consequências

- O pi e o `pi-ai` entram como dependências exatas (1.8.0). O lockfile move o `undici` de 8.11.2 para 8.12.4, porque o pi
  fixa essa versão e o `openai` aceita `>=5 <9`; o `openai` continua na 7.59.0.
- O Hermes continua existindo para o fallback e para quem ficar em `AGENT_RUNTIME=hermes`; a ADR 0018 só muda quando a
  virada acontecer.
- Os próximos perfis (refeições, e-mail, WhatsApp, geral) usam o mesmo executor, catálogo e armazém de sessão; só trazem
  arquivo de perfil, ferramentas novas e o despacho.
- Uma execução que cai no meio deixa as entradas já finalizadas na sessão (o pi só grava o que terminou); o turno seguinte
  segue dali.
