---
status: accepted
date: 2026-12-26
---

# A pessoa escolhe o que cada agente dela pode usar, recurso por recurso

Pedido do dono do repo em 26/12/2026. Emenda a [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md), item 4 ("O acesso
continua sendo o papel").

> Emendada pela [ADR 0097](./0097-skills-que-vem-com-o-app-e-skills-que-a-pessoa-instala.md): além das skills do app, a pessoa instala as
> dela, e cada agente guarda quais usa. Emendada também pela
> [ADR 0108](./0108-ferramentas-mcps-e-skills-em-secoes-e-os-arquivos-do-agente-a-vista.md): os grupos
> da ficha ficam em seções (ferramentas, MCP, skills e comandos), e os MCPs têm grupo próprio. E pela
> [ADR 0109](./0109-cinco-permissoes-no-lugar-dos-tres-niveis.md): a pessoa escolhe por cinco permissões, das quais sai o nível, e
> apagar, que nunca vem ligado, é um recurso.

## Contexto

O agente da pessoa tinha uma escolha só, com três níveis: o app, o app e a internet, ou tudo com código. Quem queria um agente que
lesse a agenda sem criar nada, ou que usasse o terminal só com o `git`, não tinha como dizer. O dono pediu um seletor de ferramentas,
MCPs, skills, comandos e outras travas em cada agente, e decidiu duas coisas: quem escolhe é a própria pessoa, sem uma lista do
administrador por cima, e "comandos" são os dois tipos, os programas do terminal e os comandos com barra do chat.

## Decisão

1. **O nível continua sendo o máximo.** `organizador`, `researcher` ou `coder` seguem no token da execução e no box. Os recursos só
   tiram coisas de dentro do nível, nunca acrescentam.
2. **Os recursos são uma lista fechada do app** (`packages/contracts/src/agent-features.ts`), em seis grupos: App, Internet, Ferramentas e
   MCP, Skills, Computador e Comandos do chat. Cada um diz o nível em que aparece e o que libera: ferramentas, um servidor MCP,
   uma skill ou um comando. Um teste (`test/general-agent/roles.test.ts`) recusa ferramenta, servidor ou skill de um papel sem recurso.
3. **O que se guarda** (`person_agents.features` e `programs`): `null` é tudo o que o nível oferece, inclusive o que o app ganhar depois;
   uma lista é só o que está nela. Por isso, no agente que a pessoa ajustou, um recurso novo do app nasce desligado. Ligar tudo de novo
   volta a `null`.
4. **Quem corta é o worker, ao montar a execução** (`general-agent/features`). O que está desligado não chega ao modelo, nem pelo
   codemode, nem pelo Subagente; servidor MCP desligado nem é ligado. O prompt diz o que falta, para o agente não prometer. Um agente
   de código sem nenhum recurso do Computador roda sem acordar o computador da pessoa.
5. **O retrato leva os recursos.** A `routing.decision` os guarda, e a nova tentativa usa os da época.
6. **Programas do terminal.** Qualquer um, ou só os da lista da pessoa. O worker lê o comando antes de mandá-lo ao box e recusa o
   programa fora da lista e o comando que não dá para conferir só lendo. Vale também para o que a tela inteira abre.
7. **Comandos do chat** (`/email` e `/compact`). Chegam antes de haver agente para o turno; vale o ajuste de agora do último agente que
   respondeu na conversa. Sem nenhum, com ele removido, no modo modelo ou na conversa que já ligou o Gmail, o
   comando é livre.
8. **Só quem recebe pedidos tem recursos.** O Verificador não usa ferramentas, e o Subagente só lê páginas, quando quem o chamou pode.

## Limites

- **A lista de programas é uma trava de uso, não uma barreira de segurança.** `python3`, `npm` ou `git` liberados rodam outros programas
  por dentro, e "Tela inteira" pode digitar num terminal. Também o Terminal muda arquivos com "Mudar arquivos" desligado. A barreira
  continua sendo o box de cada pessoa. A ficha diz isso.
- **Agente no Claude (local)** usa as ferramentas do próprio Claude do dono da máquina e não obedece aos recursos, como já não obedecia
  ao nível. A ficha avisa.
- **Conversa com o Gmail** roda sem agente (ADR 0049) e, portanto, sem os recursos de nenhum.
- **Tarefa agendada** criada por um agente ajustado roda com o perfil das agendadas, não com os recursos dele, e só começa depois que
  a pessoa a ativa (ADR 0081). A exceção é o que escreve com a chave da pessoa (hoje o GitHub, [ADR 0095](./0095-o-que-o-agente-escreve-com-a-chave-da-pessoa.md)):
  a tarefa só o recebe se o agente que a criou o usa **na hora de rodar**, pelo nível e pelo interruptor. A de um agente removido não o
  recebe. A que a pessoa criou, ou a Conversa, segue como antes. Quem criou fica em `agent_schedules.meta.createdByAgentId`.
- **Os caminhos rápidos do app** (consulta e registro direto no banco) são do app, não de um agente.
- Pedir confirmação a cada uso de um recurso é outro assunto (#569).

## Consequências

- Ferramenta, servidor MCP ou skill nova de um papel precisa entrar num recurso, na web e no Android ao mesmo tempo.
- Desligar "Criar projetos", por exemplo, também tira `apply_changes`, que grava os quatro tipos de item numa chamada: o agente passa a
  gravar um item por vez.
