---
status: draft (a revisar)
date: 2026-12-13
---

# TDD: Perfil do agente por projeto, com capabilities carregadas sob demanda

> **A revisar** (2026-12-17): o [TDD do serviço do agente](./servico-do-agente.md) e as ADRs 0050 e 0051 mudam a base deste
> desenho. O **Papel** escolhido pelo JEV substitui a "base"; o perfil do projeto, quando vier, só restringe um papel, e o
> "o JEV não participa dessa escolha" (item 7) deixa de valer para o papel. O catálogo e a carga sob demanda continuam
> válidos como ideia, agora dentro do serviço.

## Contexto e objetivo

A ideia de partida era o JEV, antes do chat, escolher as tools, skills, MCPs e o modelo de uma instância do pi para cada
pedido. Três coisas pesam contra isso:

- **O JEV só classifica.** Ele responde perguntas de sim ou não com probabilidade e não gera configuração. A ADR 0020 mediu
  uma pergunta por operação e aposentou o desenho: com 7 perguntas, 27 de 28 pedidos caíram no fallback.
- **Esquecer uma capability quebra o turno.** Uma capability inativa não chega ao modelo nem pelo nome (`capability.ts`).
  Então esquecer uma ferramenta quebra o turno, e uma a mais custa só alguns tokens.
- **O modelo já tem dono.** A escolha do usuário vai em todo pedido (ADR 0019/0037).

Objetivo deste desenho:

- O agente geral recebe um conjunto **estável por projeto** (o perfil). O projeto já é obrigatório em toda thread
  (ADR 0045).
- O próprio agente pode **carregar mais capabilities no meio do turno**, a partir de uma lista que o dono liberou para o
  projeto.
- A escolha que valeu em cada turno fica registrada no log da execução.

## Fora de escopo

- Mudar o JEV. As três perguntas, a certeza de 0,7 e os destinos `query`, `write` e `config` ficam como na ADR 0041.
- Um planejador generativo antes do turno. É uma chamada a mais e mais um modelo adivinhando (rejeitado na ADR 0020).
- Descarregar uma capability no meio do turno. Só se acrescenta.
- MCP por stdio dentro do container (ver Fase 4).

## Termos

- **Catálogo**: a lista fechada, em código, das capabilities que um perfil pode citar. Cada uma tem um nome estável, um
  resumo de uma linha, um risco e uma fábrica.
- **Perfil do projeto**: as capabilities de base, as carregáveis e o modelo padrão de um projeto do usuário.
- **Base**: as capabilities ativas desde o começo do turno.
- **Carregável**: uma capability que o agente pode ativar com `load_capability`. Ela não está ativa no começo do turno.

## Design proposto

### 1. Catálogo fechado no worker

Arquivo: `apps/worker/src/agents/chat-turn/catalog.ts`.

O catálogo fica no worker, não em `packages/agents`. O pacote não conhece nenhuma capability nem o domínio
(`assemble-agent.ts`), e a fábrica da capability de domínio precisa do `TurnContext`.

```ts
interface CatalogEntry {
  name: string;                       // o mesmo nome da AgentCapability
  summary: string;                    // uma linha, mostrada ao agente na lista de carregáveis
  kind: "builtin" | "skill" | "mcp";
  risk: "read" | "write" | "external"; // external = envia dados para fora (web, MCP de terceiros)
  requires?: string[];                // variáveis de ambiente; sem elas, a entrada fica indisponível
  // `resolved` é o modelo já escolhido (item 3): o `sub-agent` roda com ele.
  // `undefined` quando a execução não tem o que a capability precisa (ex.: `conversation-actions` sem conversa).
  create(ctx: TurnContext, resolved: ResolvedModel): AgentCapability | undefined | Promise<AgentCapability | undefined>;
}
```

Ordem da montagem no destino `agent`:

1. ler o perfil;
2. resolver o modelo (item 3);
3. criar as capabilities.

Uma fábrica que devolve `undefined` não conta como "ignorada" no registro: é o caso normal de hoje.

- **Teste de invariante.** Os nomes de capability são únicos. Nenhum nome de tool se repete **entre todas as entradas**, não
  só entre as ativas: qualquer combinação pode ficar ativa, e `assembleAgent` lança erro com uma tool duplicada.
- **Entradas de hoje:**
  - `domain`, `web-access` e `sub-agent`;
  - as de `chatCapabilities` (`scheduling`, `conversation-actions`).
  
  `chatCapabilities` passa a ler do catálogo, para não haver duas listas.
- **O perfil vale só para o destino `agent`.** Cada destino continua com a sua lista fixa:
  - `write` segue sem `scheduling`, para não confundir série com tarefa agendada;
  - a execução agendada nunca recebe `scheduling`, mesmo que o perfil a cite, e o teste de invariante em
    `scheduled-run.integration.test.ts` continua valendo.
  
  O perfil não acrescenta nada fora do destino `agent`.

### 2. Perfil do projeto (`agents.db`)

A próxima migration do `agents.db` cria a tabela `project_agent_profiles`. O número fica para a hora do PR: pela ADR 0039, item 8, as migrations são sequenciais e outro PR aberto pode já ter reservado o seguinte.

| coluna | |
| --- | --- |
| `user_id`, `project_id` | chave primária. O `project_id` é lógico, porque o projeto mora no `app.db` (ADR 0039). |
| `base` | JSON, lista de nomes do catálogo |
| `loadable` | JSON, lista de nomes do catálogo |
| `model` | JSON `ModelChoice` ou nulo |
| `version` | inteiro, sobe a cada gravação |
| `updated_at` | |

- **Sem linha para o projeto, vale o perfil padrão**, igual ao comportamento atual:
  - base: `domain`, `web-access`, `sub-agent` e os extras do chat;
  - carregáveis: nenhuma.
  
  Ligar o recurso não muda nada até alguém editar um perfil.
- **Um nome gravado que saiu do catálogo, ou que está indisponível** (falta a variável de ambiente), é ignorado na montagem e
  aparece no registro do turno (item 6). Não é erro, porque `selectActive` lança erro com nome desconhecido e um perfil
  antigo não pode derrubar o chat.
- **Projeto apagado.** O perfil fica órfão e é ignorado. A leitura parte do projeto da thread, nunca o contrário.
- **Só o dono edita**, com o gate atual. A API acessa por `@repo/agents/store`, como o resto do `agents.db`.

### 3. Modelo: quem vence

Ordem: **a escolha do usuário no turno, depois o `model` do perfil, depois o padrão do ambiente**. Só a função
`agentChoice` em `destinations/agent.ts` muda: ganha o degrau do meio. Por isso o perfil é lido antes de resolver o modelo.

A regra do `claude_code` não muda: ele é do modo modelo, não do pi, e cai para o próximo degrau.

Se o provedor do perfil estiver sem chave, vale o padrão do ambiente, e o registro do turno diz o motivo.

### 4. Carga sob demanda: a capability `capability-loader`

Neste item, **turno** é o turno do chat (uma execução) e **passo** é uma volta do laço do pi: uma chamada ao modelo e as
tools que ela pediu, o que `maxTurns` conta.

**A tool.** `load_capability({ name })`.

- Só entra no turno quando o perfil tem pelo menos uma carregável disponível.
- A `instruction` dela lista as carregáveis ainda inativas, no formato `nome — resumo`.

**O que acontece numa chamada:**

1. Confere se o `name` está em `loadable`, disponível e ainda inativo. Senão, devolve um erro de tool em texto, com a lista
   válida.
2. Cria a capability e confere se as tools dela colidem com as ativas.
3. Guarda a ativação como pendente e devolve, **como resultado da tool**, a `instruction` da capability. O prompt de sistema
   não muda no meio do turno.
4. Grava `capability.loaded { name, toolCallId }`.

**Como as tools entram.** O loop do pi copia as tools no começo da execução (`createContextSnapshot`), então mudar
`agent.state.tools` durante a execução não tem efeito. A troca entra pelo `prepareNextTurnWithContext` do `Agent`
(pi-agent-core 1.9.1, conferido em `agent-loop.js`):

- o gancho roda depois que os resultados das tools do passo entraram e antes da próxima chamada ao modelo;
- ele recebe o passo que terminou (`AgentTurnContext`), e as tools atuais estão em `turn.context.tools`;
- ele devolve `{ context: { ...turn.context, tools: [...(turn.context.tools ?? []), ...novas] } }`;
- antes da próxima chamada, o `declareToolChanges` do loop põe na transcrição uma mensagem de sistema com `toolsAdded`.

**Mudanças em `packages/agents`**, ainda sem conhecer nenhuma capability em particular:

- `assembleAgent` aceita `loadable: AgentCapability[]` e expõe `activate(name)`;
- faz a mesma checagem de nome duplicado já usada para as ativas;
- o `dispose` passa a incluir as capabilities carregadas.

**Limites:**

- no máximo 3 cargas por turno do chat;
- uma chamada repetida devolve o mesmo resultado, porque a idempotência é por `toolCallId`, como em `conversation-actions`.

### 5. Retomada e turnos seguintes

- **Retomada da mesma execução.** O `runAgent` monta o agente de novo a partir da transcrição gravada, que já tem as
  chamadas de `load_capability` e as chamadas às tools carregadas. Antes de montar, ele lê as cargas bem-sucedidas da
  transcrição e as põe em `active`. Sem isso, `findUnansweredToolCalls` roda de novo uma chamada a uma tool que não existe.
  Teste de queda no meio em `test/agent-runs/`.
- **Próximo turno da mesma conversa.** Cada turno é uma execução nova, e a história entra só como texto (`historyBlock`).
  Proposta: as cargas da conversa entram na base dos turnos seguintes, lidas dos `capability.loaded` das execuções da thread.
  Elas nunca vão sozinhas para o perfil do projeto: no máximo, a tela sugere "adicionar ao perfil".

### 6. O que fica registrado (`@repo/contracts/agent-runs`)

Duas atualizações novas no vocabulário de `ctx.updates`:

- `profile.applied { source: "project" | "default", version?, base, loadable, model, ignored: [{ name, reason }] }`, uma por
  turno do destino `agent`;
- `capability.loaded { name, toolCallId }`.

A aba "Processo" da execução mostra as duas, ao lado de `routing.decision`. Quando um turno falha, isso mostra se o problema
foi o perfil ou o agente.

### 7. Segurança

- O texto do pedido nunca amplia permissões. No pior caso, o agente carrega algo que o dono já liberou para aquele projeto.
- Entradas com `risk: "write"` ou `"external"` só ficam carregáveis quando o dono as marca no perfil. O perfil padrão não as
  libera.
- O JEV não participa dessa escolha.

## Fases

1. **Catálogo e perfil padrão, sem mudar o que o agente faz.** O catálogo, `chatCapabilities` lendo dele, `profile.applied`
   com `source: "default"` e o teste de invariante das tools.
   - O vocabulário de `@repo/contracts/agent-runs` ganha `profile.applied` e `capability.loaded`. Como `packages/contracts`
     muda, é preciso rodar `pnpm --filter @repo/mobile run test`.
   - Conferir antes se o Android publicado ignora um tipo de atualização desconhecido ou se quebra ao ler a execução.
   - Se a aba "Processo" mostrar as duas atualizações, isso é mudança visível: entra no web e no Android, com a linha em
     `docs/mobile-parity.md`.
2. **Carga sob demanda.** `capability-loader`, `activate` no `assembleAgent`, a retomada e o teste de queda no meio. Dá para
   testar com um perfil escrito à mão no banco.
3. **Perfil persistido.** Migration 0003, `GET`/`PUT /api/projects/:id/agent-profile`, tela do perfil no projeto no web e no
   Android (paridade, `docs/mobile-parity.md`) e o degrau do modelo.
4. **MCP.**
   - Um adaptador `createMcpCapability({ server, url, allowTools })` com o `@modelcontextprotocol/sdk`, que já é dependência
     de `apps/mcp` e do pi.
   - A conexão abre quando a capability é carregada, não na montagem.
   - As tools ganham o prefixo `mcp_<server>_<tool>`, para não colidir.
   - Só servidores HTTP, com segredos vindos do ambiente (1Password). Por stdio, o worker abriria binários dentro do container.
5. **Skills.** Uma entrada `kind: "skill"` não tem tools. A carga devolve o corpo da skill como resultado da tool: o modelo
   recebe o texto só quando pede, como nas skills dos agentes de código.

## Questões abertas

- A execução agendada (`scheduled-run.ts`) usa o perfil do projeto da thread? Hoje ela usa `domain`, `web-access` e
  `sub-agent` fixos.
- O modo modelo no pi (`model/pi-turn.ts`) deveria ler o `model` do perfil? Este desenho diz que não (item 1).
- As cargas da conversa passam para os turnos seguintes (item 5) por padrão, ou só quando o dono liga essa opção no perfil?
- Teto de cargas por turno: 3 é palpite.

## Medições antes da Fase 3

- **Cache de prompt por provedor** (anthropic, openai, openrouter). Comparar `usage` de tokens em cache num turno sem carga
  e num turno com uma carga no meio. A mensagem `toolsAdded` vem depois do prefixo, mas cada provedor trata a lista de tools
  de um jeito.
- **Se o agente realmente carrega quando precisa.** Frases informais pedindo algo que só uma carregável faz, rodadas no
  modelo de verdade, várias vezes. Contar quantas vezes ele carrega, carrega a capability errada ou responde sem carregar.
