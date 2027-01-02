---
status: accepted
date: 2026-12-27
---

# Skills que vêm com o app e skills que a pessoa instala do GitHub

Pedido do dono do repo em 27/12/2026: "devo poder instalar novas skills se quiser, devemos ter a desktop-agent da Vercel também, as
skills do Matt Pocock, entre outras que veremos". Emenda a [ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md): o
grupo Skills da ficha deixa de ser só a lista fechada do app.

> Emendada pela [ADR 0108](./0108-ferramentas-mcps-e-skills-em-secoes-e-os-arquivos-do-agente-a-vista.md):
> a ficha abre os arquivos de cada skill, do app ou instalada, só para ler.
>
> Emendada pela [ADR 0110](./0110-skills-que-a-pessoa-escreve.md): a pessoa também escreve uma skill na ficha.

## Contexto

A ficha do agente mostrava uma skill, a de pesquisa. Uma skill é um texto (`SKILL.md`, com arquivos de apoio) que o agente lê quando o
assunto pede. Há repositórios públicos cheios delas, no formato que os outros agentes já usam.

## Decisão

1. **Skills do app.** Ficam copiadas em `apps/worker/skills/`, com a licença e o commit de origem no `README.md` da pasta: 23 do
   Matt Pocock, a `agent-desktop` da Vercel e a de pesquisa. Cada uma é um recurso da lista fechada da ADR 0096, com interruptor próprio.
2. **Skills instaladas.** São da pessoa (`person_skills`, no `app.db`), no máximo 50. Ela escreve `dono/repositório` ou cola o endereço
   de uma pasta do GitHub, vê as skills que há ali e instala uma. O texto e os arquivos de apoio ficam guardados no banco, na versão
   (commit) que ela viu; nada se atualiza sozinho. "Atualizar" aparece quando a pasta mudou.
3. **Cada agente diz quais instaladas usa** (`person_agents.skills`, uma lista de ids). Instalar não liga nada nos outros agentes: só no
   que está aberto na ficha, e só quando a pessoa o salva. Ligar tudo (`features: null`) não inclui as instaladas.
4. **Quem baixa é a API**, só de `api.github.com` e `raw.githubusercontent.com`, com tamanho e número de arquivos limitados, sem chave e
   sem nada da pessoa no pedido. O agente não instala skill: as rotas só aceitam a sessão da pessoa.
5. **Uma skill não dá ferramenta nenhuma.** O que ela pede e o agente não tem continua faltando. A que traz programas, ou avisa que
   precisa deles (`allowed-tools` com `Bash`, ou `compatibility` que exige algo), só aparece em agente com código, e só entra na execução quando o computador está ligado. A `agent-desktop` só entra
   com a Tela inteira ligada. A que pede para ser usada só a pedido (`disable-model-invocation`) vai numa lista à parte do prompt.

## Por que o texto instalado não passa pela conferência de injeção

A conferência (ADR 0062) procura texto que dá ordens ao agente. Uma skill é isso: ela recusaria quase todas. No lugar dela:

- a pessoa escolhe a origem, tem o link para ler o texto naquela versão, e a tela avisa para instalar só de quem ela confia;
- a versão é fixa: quem controla o repositório não muda depois o que já foi instalado;
- a skill não amplia ferramentas, e as travas de cada uma (box, saída por lista, confirmação de tarefa agendada, Gmail sem web) seguem;
- o texto passa pelo mesmo tratamento do que vai ao modelo: caracteres invisíveis saem e segredos conhecidos são mascarados.

O risco que sobra é aceito: uma skill ruim instalada e ligada pela pessoa orienta mal o agente dela, com as ferramentas que ela já deu.

## Limites

- Só repositórios públicos do GitHub. Colar um texto ou mandar um arquivo ficou de fora.
- Sem chave, o GitHub aceita 60 pedidos por hora para o servidor inteiro; ao passar disso a tela pede para esperar.
- Imagens, links e arquivos grandes demais não são guardados; a tela diz quantos ficaram de fora.
- Agente no Claude (local) e conversa com o Gmail não usam estas skills, como os demais recursos (ADR 0096).

## Consequências

- Skill nova do app: pasta em `apps/worker/skills/`, recurso em `packages/contracts/src/agent-features.ts`, papel no catálogo e a mesma
  linha no Android.
- A API passa a falar com o GitHub (`docs/rede-do-cluster.md`; a porta 443 de saída já existia).
