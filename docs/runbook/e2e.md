# E2E (Playwright): cenários, ordem aleatória, orçamento de tempo e diagnóstico

O e2e fica em `test/e2e/` e sobe a pilha inteira (web, auth, API e worker de agentes em SQLite temporário, serviços externos e modelos de IA simulados por
`external-mocks.mjs`). Este é o documento único do e2e: perfis, cenários, ordem aleatória, orçamento e rastro ficam
aqui; `docs/runbook/pipeline-local.md` (passo `e2e` do pipeline) e `.agents/skills/running-tests/SKILL.md` só apontam
para ele, e `.agents/skills/e2e-tests/SKILL.md` diz como escrever um cenário novo.

## Perfis: desktop e celular

O e2e tem dois projetos do Playwright (`test/e2e/playwright.config.ts`). `desktop` roda a suíte inteira, menos os
cenários marcados `@mobile-only`. `mobile` (janela 390x844, `isMobile` e toque) roda só os cenários marcados com a tag
`@mobile` ou `@mobile-only`: criar, abrir e editar tarefa, a agenda e a barra inferior de navegação. O `test:e2e` do
pipeline roda os dois, e o `list` mostra o projeto antes de cada teste (`[mobile] › arquivo › título`). Para
rodar só um perfil, o pnpm repassa a flag sem `--` (com `--` literal o Playwright ignora o filtro e roda tudo):

```bash
pnpm run test:e2e:ai --project=mobile
pnpm run test:e2e:ai --project=desktop
pnpm run test:e2e:ai --project=mobile test/e2e/mobile-navigation.e2e.spec.ts   # perfil + arquivo
```

Marcar um cenário para o celular: `test("título", MOBILE, async (...) => ...)`, com `MOBILE` de `test/e2e/profiles.ts`
(`{ tag: "@mobile" }`); o título não muda e o perfil `desktop` continua rodando o cenário. Cenário que só faz sentido
no celular leva `@mobile-only` (não roda no `desktop`). Mantenha o subconjunto do celular pequeno (criar, abrir e
editar tarefa, barra inferior, agenda); não marque a suíte toda. Cada perfil cria os próprios usuários por arquivo,
então os dois podem rodar na mesma execução.

## Cenários por arquivo

Um usuário por arquivo (`signedInTest(__filename)`), seletores por papel e rótulo acessível, navegador sem acesso a
host externo. Uma linha por arquivo (99 cenários em 25 arquivos na execução completa, contando o perfil `mobile`):

| Arquivo | O que prova |
| --- | --- |
| `login-flow` / `login-failure` / `session` | entrar no frontend e chegar à API; credencial errada não cria sessão; página protegida leva ao login e volta (`?next=`), destino externo é ignorado, sessão que expira avisa, sair não deixa dado ao voltar |
| `invites` | convite válido cria a conta e entra; código ausente, inválido, expirado ou usado é recusado com mensagem |
| `task-create` / `task-detail` / `task-subtasks` / `task-list-states` | criar tarefa (e recusar sem título), o que o detalhe mostra, editar, concluir e desfazer, conflito de edição e de status, subtarefas e contagem, lista vazia, com erro da API (com nova tentativa) e com muitas tarefas |
| `task-boundary` / `projects` / `artifacts` / `share-link` | outro usuário não lê nem altera tarefa, projeto ou artefato (tela e API); projeto criado no formulário e projeto padrão; nota longa com acentos e emojis volta idêntica; link de compartilhamento gerado, inválido e revogado |
| `tarefas-conversas` | a conversa que só existe no `agents.db` não é linha da lista de Tarefas (nem com as gavetas abertas), aparece na lista de threads de Execuções e a thread dela abre a conversa no chat; a tela não tem linha de agente: ao lado de uma tarefa de pessoa e de uma execução `food-generation` concluída pelo worker, só a tarefa é linha, e a lista de tarefas acompanhadas é lida com `actor=human` |
| `agenda` | tarefa perto da meia-noite UTC cai no dia de São Paulo, recorrência no horário de SP, troca de mês |
| `scheduled-task` / `chat-agendamento` | tarefa agendada criada pelo formulário, "Executar agora" até a resposta, abrir a execução, editar pelo detalhe e excluir levando a execução junto; o texto de exemplo do nome cabe em 375px (só no perfil `mobile`); rotina pedida ao chat sem horário vira pergunta, e a resposta cria a tarefa; pelo chat, a tarefa nasce aguardando a ativação e o botão "Ativar" do cartão a ativa |
| `chat-agente` / `chat-agente-falha` | passo atual e resposta final do chat, falha do modelo com "Tentar de novo", tarefa de chat ligada à conversa |
| `chat-conversa` | a conversa não tem página de resumo: a conversa criada pelo chat e uma que só existe no `agents.db` reabrem no chat pelo "Abrir a conversa" da thread (sem tocar em tarefas), e a conversa em andamento aparece na gaveta de execução e abre no chat ao tocar na linha |
| `chat-roteador` | o Roteador pergunta com opções (a palavra `rota-pergunta`), a conversa reaberta mantém a pergunta, a opção escolhida pelo teclado vai ao agente dela, que encabeça a resposta com o modelo no rodapé, e a escolha continua marcada depois de reabrir |
| `agent-runs` | o assistente (`/{userId}/assistente`) e as execuções de agente (`/{userId}/execucoes`): mandar a mensagem abre a execução com o projeto escolhido (uma execução retida na fila aparece em "Em andamento" como "Na fila") e o histórico filtra por projeto no menu da barra; a resposta aparece ao vivo pelo SSE no turno do assistente (a ferramenta e o rascunho do texto) e recarregar no meio reconstrói pelo log e reabre o stream do cursor sem perder nem repetir; "Parar" cancela o turno; o detalhe segue a execução (aba Processo com as ferramentas), cancela (em andamento mostra "pedido" com a espera máxima até o worker fechá-la; na fila, para na hora) e lista tarefas e artefatos criados, com link que abre o registro, também no turno do assistente; o histórico separa o que terminou por situação (Para revisão, Para depois, Revisadas) e a troca de situação na linha sobrevive ao recarregar; as tarefas agendadas moram em `/{userId}/execucoes/agendadas` (criar, detalhe, editar), com o aviso quando a lista (`GET /api/requests/scheduled`, ainda sem backend) não carrega; a lista de tarefas e a agenda não mostram execuções; outro usuário não abre a execução. Os corpos por tipo (deploy, execução agendada, transcrição, conteúdo salvo) só têm teste de componente: o backend ainda não cria execuções desses tipos. O worker e o modelo são os de verdade (ver "Worker e modelo no e2e") |
| `alimento-geracao` | um alimento criado pela API é preenchido pelo worker (a execução `food-generation`) e o pedido termina `completed` |
| `deploy-run` | uma execução de deploy que falhou aparece no histórico de Execuções e o detalhe mostra o retrato do pipeline e o log da etapa; a de outro usuário não é encontrada |
| `worker-smoke` | a execução criada pela API é pega pelo worker, que é outro processo, chama o mock HTTP do modelo e termina `succeeded` com a tarefa que o roteiro mandou criar, ligada à execução |
| `pages-sweep` | toda página do web abre sem erro de página, `console.error` nem requisição externa, e toda rota nova precisa entrar na lista ou nas exceções |
| `mobile-navigation` | barra inferior do celular (só no perfil `mobile`), com as quatro abas, a quarta (Execuções) inteira na largura de 390 px |

Para a lista exata de títulos: `pnpm exec playwright test --config test/e2e/playwright.config.ts --list`.

Módulos de apoio em `test/e2e/` (procure aqui antes de criar um novo): `signed-in-test.ts` (`signedInTest`: `page`,
`owner`, `other` e `otherPage` já logados; `E2eUser`, de `create-file-user.ts`, é o tipo do usuário), `login-screen.ts`
(login pela tela), `web-url.ts` (`webUrl`, para páginas e `/api/...`), `task-api.ts` (dados pela API), `agent-runs-seam.ts` (lê o `agents.db` pelos repositórios do `@repo/agents/store`, sem pi: `readRun`, `waitForRun`, e `enqueueHeldRun`, uma execução que o worker nunca pega; o `global-setup` exporta `E2E_AGENTS_DATABASE_PATH` e `E2E_WORKER_PID`), `task-form.ts`
(`createTaskThroughForm`), `chat.ts` (`sendChatMessage`, `chat`, `chatStatus`), `timeline-day.ts` (`TIMELINE_ZONE`,
`todayInTimeline`), `session-status.ts` (`browserGetStatus`) e `profiles.ts` (`MOBILE`).

## Worker e modelo no e2e

O `global-setup` constrói e sobe também `apps/worker/dist/main.js`, um processo a parte como em produção, com o mesmo preload de
MSW (`external-mocks.mjs`) e o mesmo ambiente dos outros serviços, mais `WORKER_AGENTS_LEASE_MS=9000`,
`WORKER_AGENTS_CANCEL_POLL_MS=2000` (a API lê o mesmo valor: a espera máxima do cancelamento que a tela mostra é a consulta do worker, "até 2 s", e não depende do lease) e `WORKER_AGENTS_POLL_MS=100`.
O worker não tem porta HTTP: o `global-setup` espera a linha `Worker pronto` do log (e confere que o processo não saiu).
Como o worker pega **toda** execução `general-agent` do `agents.db`, nenhum cenário conduz o job por conta própria: cria a
execução (tela ou API), deixa o worker rodar e lê o resultado (`waitForRun`). O que só existe enquanto a execução espera
(a lista "Na fila", o cancelamento imediato) usa `enqueueHeldRun`.

O modelo é simulado em HTTP: o provedor `openrouter` do pi-ai faz `POST https://openrouter.ai/api/v1/chat/completions` (SSE,
`stream: true`, `tools`) com o `fetch` global, que o MSW do preload intercepta (o SDK da OpenAI lê o `fetch` global ao criar o
cliente a cada chamada). O handler único em `model-mocks.mjs` responde a qualquer modelo desse endpoint como o agente (o padrão do usuário, `AGENT_MODEL`,
gravado por `connect-model.ts` — `signedInTest(__filename, { model: true })` —, ou o que o chat do web escolhe) e responde com stream ou, sem `stream`, com o corpo único. Desde o corte da S22b (#352) toda mensagem do
chat vira um turno `chat-turn` rodado pelo worker: o Roteador (o modelo barato na nuvem) é simulado no mesmo arquivo e os cenários do
chat (`chat-*.e2e.spec.ts`) são roteiros de `AGENT_SCRIPTS`; `falhaprimeiro` faz as primeiras tentativas do job falharem. **Roteirizar**: acrescente um
item a `AGENT_SCRIPTS` (`{ match, steps }`) e escreva o prompt do cenário com a palavra que só ele casa e, no fim, um
carimbo numérico (`Date.now()`); `steps[n]` é a resposta da rodada `n` do modelo e aceita `text`, `chunks` + `chunkDelayMs`,
`toolCalls`, `delayMs`, `hold` (nunca responde: serve ao cancelamento), `status` e `error`; `text`, `chunks` e os `arguments`
das ferramentas podem ser funções do prompt (a documentação completa está no topo de `AGENT_SCRIPTS`). Um prompt sem roteiro
recebe a resposta padrão e um prompt com `simularfalha` recebe 400. O worker só grava o rascunho do texto a cada 400
caracteres, então o texto curto só aparece na mensagem final.

Nos testes de integração o mesmo mock serve sem processo: `test/integration/api-worker-seam.ts` hospeda a API de verdade e o
runtime do worker no mesmo processo de teste (`apps/api` não importa `apps/worker`, então toda suíte "API + worker" mora numa
pasta de `test/` e usa essa costura); `startApiWorkerSeam()` e `startWorker({ resolved })` (modelo roteirizado do pi) ou
`startHttpModelMock()` + `startWorker({ http: true })` (provedor de verdade contra os roteiros do e2e). Exemplos:
`test/agent-runs/agent-runs.test.ts` e `test/agent-runs/http-model.test.ts`.

## Rodar um só

O pnpm repassa flags e argumentos sem `--` (com `--` literal o Playwright ignora o filtro e roda tudo):

```bash
pnpm run test:e2e:ai test/e2e/agenda.e2e.spec.ts                       # um arquivo
pnpm run test:e2e:ai -g "near UTC midnight"                            # um cenário pelo título (trecho ou regex)
pnpm run test:e2e:ai --project=desktop test/e2e/agenda.e2e.spec.ts -g "months"   # perfil + arquivo + título
```

Cada execução faz `turbo build` (do cache, quando nada mudou; o web leva uns 16 s para compilar) e sobe o web compilado, como em
produção. Rode uma suíte por vez na worktree: a integração também compila os `dist/`, e só a bateria sabe rodar as duas juntas. O endereço é `localhost` porque a sessão usa cookie
`secure`, que o Playwright só manda por HTTP a esse nome.

`BRAID_E2E_WEB=dev pnpm run test:e2e:ai ...` sobe o `next dev`. É mais lento, mas mostra no console os avisos do React que a
versão compilada não emite (`key` repetida ou ausente, elemento aninhado errado) e as mensagens de erro inteiras. Use com o
`pages-sweep`, que falha com qualquer `console.error`, ao criar uma tela ou mexer na estrutura de uma. A bateria o roda assim
na etapa `e2e-dev`.

## Ordem aleatória

O Playwright não embaralha nada sozinho. `BRAID_E2E_SHUFFLE` liga o modo aleatório em `playwright.config.ts`:

```bash
BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai            # sorteia uma semente e a imprime: "[e2e] ordem aleatoria, semente N"
BRAID_E2E_SHUFFLE=1807450918 pnpm run test:e2e:ai   # repete a ordem daquela semente
BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai --workers=4   # cenários do mesmo arquivo caem em workers diferentes
```

O que muda no modo aleatório: cada (perfil x arquivo) vira um projeto (`desktop:agenda.e2e.spec.ts`,
`mobile:agenda.e2e.spec.ts`) e os projetos saem em ordem sorteada pela semente; `fullyParallel` liga, então cada
cenário é um grupo próprio e, com mais de um worker, cenários do mesmo arquivo caem em workers diferentes, cada um com o
`beforeAll` dele (usuários novos). Como os projetos mudam de nome, para filtrar um perfil use curinga:
`--project='mobile*'`.

Limites, ditos com franqueza: não há permutação **dentro** do arquivo (o Playwright não oferece); com `--workers=1`,
os cenários de um arquivo seguem na ordem escrita. Dependência entre cenários do mesmo arquivo aparece quando há
mais de um worker (outro worker, outros usuários).

Prova de que a suíte inteira passa em ordem aleatória (70 cenários, todas verdes): sementes 1807450918 (2 workers),
517438572 (2 workers), 1073458539 (`--workers=4`) e 1437038371 (2 workers). O modo aleatório achou um defeito de
`signedInTest`: `browser.newContext()` herda o `storageState` da fixture, então um worker que repetia o `beforeAll`
abria o login já logado como o usuário anterior (a tela de login nem aparecia); `signIn` agora começa sem sessão.

O e2e não roda mais no GitHub Actions (só no pipeline local, ver `docs/runbook/pipeline-local.md`), e o pipeline roda
na ordem do config. A ordem aleatória é manual: `BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai` imprime a semente; falhou
numa ordem? Rode com a mesma semente e abra o rastro (abaixo).

## Orçamento de tempo

A suíte roda com um worker a cada 4 núcleos, até 4, também na bateria e no pipeline. `BRAID_E2E_WORKERS=1` ou `--workers=1`
muda. Com 4, ela usa uns 8 núcleos e 5,6 GB; por isso ocupa 2 vagas da fila (`docs/runbook/bateria-e-fila.md`).

| Medida | Workers | Tempo |
| --- | --- | --- |
| 2026-12-28, 121 cenários, web compilado, sozinho | 4 | 2,1 min |
| 2026-12-28, 121 cenários, web compilado, na bateria | 4 | 1,9 min |
| 2026-12-27, 121 cenários, `next dev`, sozinho | 4 | 3,4 min |
| 2026-12-27, 121 cenários, `next dev`, na bateria | 1 | 8,1 min |

**Faixa esperada do passo `e2e` no pipeline: 2 a 4 minutos.**

Se estourar (passo acima da faixa de forma repetida), nesta ordem:

1. Veja qual arquivo ou cenário engordou (o `list` mostra o tempo de cada cenário) e corte espera inútil antes de
   aceitar lentidão; prepare dados pela API (`task-api.ts`) em vez de pela tela, e evite navegar por cliques onde um
   `goto` serve (a agenda abre em "hoje" do servidor: use um dia âncora perto de hoje, não datas distantes).
2. Divida por arquivos em paralelo: `--shard=1/2` e `--shard=2/2` em duas execuções (por exemplo, dois jobs de uma matriz, se o e2e voltar a um CI). **Todas as
   execuções precisam da mesma ordem**: com `BRAID_E2E_SHUFFLE=1` cada job sortearia a sua semente e os shards
   se sobreporiam, deixando testes de fora. Use a mesma semente numerica em todos (por exemplo `BRAID_E2E_SHUFFLE=12345`)
   ou `BRAID_E2E_SHUFFLE=0`, que mantem a ordem do config. Cada execução com
   `BRAID_E2E_OUTPUT_DIR` próprio para os rastros. A suíte já é independente por arquivo (usuário por arquivo, portas
   e SQLite por execução), então o shard não pede mudança nos cenários.
3. Só depois de dividir, suba o teto do passo.

## Diagnóstico de falha pelo rastro

Cada cenário que falha deixa `trace.zip` (ações, capturas, rede e console, para diagnosticar sem rodar de novo) e
`error-context.md` (a árvore de acessibilidade na hora da falha, que costuma bastar para ver o que a tela mostrava).
Onde fica o arquivo (`BRAID_E2E_OUTPUT_DIR` muda a pasta): fora do pipeline, `test/e2e/test-results/<cenário>/` (ignorado
pelo git); no pipeline local, `<git-common-dir>/braid-pipeline/logs/<sha>/e2e-results/<cenário>/` (na principal,
`.git/braid-pipeline/logs/<sha>/`), fora do git e do clone de trabalho; o fim do log da etapa `e2e`, que o painel mostra,
lista os arquivos e o comando para abri-los, e a pasta de uma execução some quando o mesmo commit roda de novo. Se a
falha veio antes de algum cenário rodar (subida dos serviços), o log diz que não há `trace.zip` e o erro está no próprio
log.

```bash
pnpm exec playwright show-trace test/e2e/test-results/<cenário>/trace.zip
```

O comando abre uma janela e precisa de ambiente gráfico. Sem ele, arraste o zip em <https://trace.playwright.dev> (o
arquivo é lido no próprio navegador, nada é enviado). Roteiro: (1) o log do cenário diz a linha e o que
esperava; (2) `error-context.md` mostra a página; (3) no rastro, a aba Network diz se uma chamada à API falhou e a
Console, se a página gritou; (4) reproduza só aquele cenário (seção "Rodar um só"); (5) se a falha só aparece em certa
ordem, rode com a semente do log (`BRAID_E2E_SHUFFLE=<semente>`).

## Limitações conhecidas

- O cenário de erro 500 da API (com "Tentar de novo") cobre só `/tarefas`: no web, projetos e artefatos não têm estado
  de erro com nova tentativa para provar.
- A ordem aleatória embaralha só **entre** arquivos (e, com mais de um worker, espalha os cenários de um arquivo); não há
  permutação dentro do arquivo.
- O e2e só roda no pipeline local e na máquina de quem o roda: nenhum pull request o executa. Falha de e2e só
  aparece depois do merge, no pipeline da `main` (o commit fica marcado como falho e nada é implantado).
  O pipeline roda na ordem do config; a ordem aleatória é manual.
