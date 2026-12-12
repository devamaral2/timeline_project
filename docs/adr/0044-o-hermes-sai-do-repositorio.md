---
status: accepted
date: 2026-12-12
supersedes: [0033]
---

# O Hermes sai do repositório e do cluster

Substitui a [ADR 0033](./0033-hermes-de-producao-atende-o-desenvolvimento.md) (o Hermes de produção atende o
desenvolvimento). Retira, nas ADRs [0018](./0018-hermes-como-fallback-do-pedido-por-passos.md) e
[0019](./0019-modo-modelo-no-chat.md), o que dizem do serviço (a NetworkPolicy `mcp-from-hermes-only` e a conexão do Hermes ao MCP),
e na [ADR 0005](./0005-skills-e-agentes-do-hermes-como-arquivos.md) o Hermes como quem edita os arquivos. A
[ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md) é a que põe o agente geral do worker no lugar dele.

## Contexto

O Hermes era um agente de terceiros, em contêiner próprio (um Deployment e um volume na VPS, um Docker local e um túnel para as
worktrees), com memória, automações em cron e as ferramentas do MCP. Era o destino de toda tarefa de agente (ADR 0018 e 0020) e o
editor dos arquivos de skill e agente (ADR 0005). Com o runtime de agentes no worker (ADR 0039 e 0040), cada um desses papéis
tem um dono no repositório: o agente geral, as tarefas agendadas e a execução `agent-file-edit`. Mantê-lo seria manter um
segundo executor, com o próprio volume, a própria chave e uma rota (`POST /api/requests/hermes`) sem teste de produto.

## Decisão

1. **Nada do Hermes fica no código nem nas operações.** Saem o cliente HTTP e o worker de turno dele, a rota `POST
   /api/requests/hermes` (hoje o `404` genérico do servidor, como qualquer rota que não existe), as variáveis `HERMES_URL`,
   `HERMES_API_KEY`, `HERMES_TARGET`, `HERMES_MCP_URL` e `AI_AUTOMATION`, o escopo `hermes-runtime` do 1Password, o
   `infra/docker-compose.hermes.yml`, `ops/hermes/**` (as skills e as automações que ele carregava), `ops/production/hermes*` e
   `sync-hermes-skills.sh`, o túnel de desenvolvimento, `scripts/hermes/**` e os scripts `hermes:*`. As skills e as
   automações ficam no histórico do git, antes desta troca; nada as lê.
2. **O MCP continua, e só a API o alcança.** A NetworkPolicy do MCP foi **renomeada** `mcp-from-api-only` (a ADR 0019 a
   mantinha como `mcp-from-hermes-only` só para o `kubectl apply` atualizar a existente) e o que a admitia além da API, o pod
   do Hermes, saiu. Como o `apply` não apaga o objeto de nome antigo, `ops/production/deploy-release.sh` roda `kubectl -n braid
   delete networkpolicy mcp-from-hermes-only --ignore-not-found` logo depois dele. **O usuário do deploy precisa da permissão de
   `delete` em `networkpolicy` no namespace `braid`.** Sem ela, a política antiga fica e o rollout continua, mas o cluster guarda
   uma regra com o nome de um pod que não existe.
3. **Os dados em disco mantêm o nome.** A pasta `hermes/` dentro de `AGENT_FILES_DIR` (`hermes/skills/<nome>/SKILL.md`,
   `hermes/agents/<nome>.md`) segue com esse nome: o `data.path` de cada artefato `skill` e `agent` já começa com `hermes/` e
   `agent-file-data.ts` o valida. Renomear a pasta exigiria uma migration dos artefatos e dos arquivos montados em produção, sem
   ganho de produto. A ADR 0005 continua a descrição da pasta; só o Hermes deixou de ser quem a edita.
4. **Os identificadores com "Hermes" ficam (ADR 0008); o texto visível diz "agente".** No web e no Android os componentes
   (`HermesBot`, `HermesComposer`, `hermes-mark`, o dock, `useHermesDock`, `data-hermes-*`) mantêm o nome interno, como a ADR 0008
   manda, e a pasta de dados continua `hermes/` (item 3). O texto que a pessoa lê trocou o nome por "agente" (decisão do dono,
   2026-12-12): "Pedir ao agente", "Pedido ao agente", "Planejar com o agente", "Passos do agente" e "Arquivo do agente", e as
   mensagens "O pedido ao agente falhou" e "O agente não criou nenhuma tarefa". Respeita o limite da ADR 0008 (nenhum texto visível
   diz Hermes) e diz a verdade: quem responde é o agente do Candeia. As fixtures do Android foram regeneradas e os testes do web, do
   Android e do e2e passaram a esperar o texto novo.
5. **A produção precisa de um desmonte manual**, que o deploy não faz porque apaga a memória e as automações do Hermes: o
   Deployment, o Service, o Secret e o PVC dele e as unidades do systemd na VPS, mais o contêiner, o túnel e a regra de firewall
   no computador de desenvolvimento. Os comandos estão em `docs/runbook/agent-runs.md`, "Hermes removal (S27)".

## Alternativas rejeitadas

- **Manter o Hermes só como o agente das automações e do `agent-file-edit`.** Era meio caminho: o executor, o volume, a chave e a
  política de rede ficavam, e o agente geral do worker já tem as ferramentas e os arquivos.
- **Manter a NetworkPolicy com o nome antigo.** Era o cuidado da ADR 0019 para o `apply` atualizar o objeto no lugar; hoje o
  nome diria que só um pod que não existe a usa, e o `delete` do deploy é uma linha.
- **Renomear `hermes/` para `agents/` na pasta de arquivos.** Migra artefatos e volume por um nome.

## Consequências

- Sem `AI_AUTOMATION`, nenhuma rota de IA responde `404` por estar "desligada": o `404` de `edit-request` hoje quer dizer arquivo
  não encontrado.
- O dono precisa fazer o desmonte da VPS e do computador, e limpar as variáveis do 1Password e do `.env.local`; a API as ignora se
  ficarem.
- As ADRs que descrevem o Hermes (0003 a 0006, 0008, 0018 a 0020, 0033) são histórico, e as de comportamento ganharam a nota de
  que foram substituídas.
- Uma automação em cron que só existia no Hermes não existe mais; as tarefas agendadas (ADR 0043) são o caminho.
- **Perda conhecida:** a skill `wearable-workout-data` (leitura dos `.fit` do relógio e `fit_to_braid.py`, que a ADR 0035 cita como
  quem aplica a regra "sempre assim" do treino) e a automação `email-do-dia` (o resumo diário dos e-mails, em
  `ops/hermes/cron/`) existiam só nas skills e nos crons do Hermes e saíram com ele (`ops/hermes/**`). Nenhuma das duas tem
  substituta hoje: o treino do relógio não entra mais sozinho e o resumo de e-mail não roda. Recriá-las como skill do agente geral e
  como tarefa agendada (ADR 0043) é trabalho aberto, acompanhado na issue
  [#359](https://github.com/devamaral2/timeline_project/issues/359).
