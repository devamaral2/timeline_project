# E2E (Playwright): cenários, ordem aleatória, orçamento de tempo e diagnóstico

O e2e fica em `test/e2e/` e sobe a pilha inteira (web, auth e API em SQLite temporário, serviços externos simulados por
`external-mocks.mjs`). Perfis (`desktop` e `mobile`), rastro e o passo `e2e` do pipeline local estão em
`docs/runbook/pipeline-local.md`; a skill `.agents/skills/running-tests/SKILL.md` resume os comandos.

## Cenários por arquivo

Um usuário por arquivo (`signedInTest(__filename)`), seletores por papel e rótulo acessível, navegador sem acesso a
host externo. Uma linha por arquivo (70 cenários na execução completa, contando o perfil `mobile`):

| Arquivo | O que prova |
| --- | --- |
| `login-flow` / `login-failure` / `session` | entrar no frontend e chegar à API; credencial errada não cria sessão; página protegida leva ao login e volta (`?next=`), destino externo é ignorado, sessão que expira avisa, sair não deixa dado ao voltar |
| `invites` | convite válido cria a conta e entra; código ausente, inválido, expirado ou usado é recusado com mensagem |
| `task-create` / `task-detail` / `task-subtasks` / `task-list-states` | criar tarefa (e recusar sem título), o que o detalhe mostra, editar, concluir e desfazer, conflito de edição e de status, subtarefas e contagem, lista vazia, com erro da API (com nova tentativa) e com muitas tarefas |
| `task-boundary` / `projects` / `artifacts` / `share-link` | outro usuário não lê nem altera tarefa, projeto ou artefato (tela e API); projeto criado no formulário e projeto padrão; nota longa com acentos e emojis volta idêntica; link de compartilhamento gerado, inválido e revogado |
| `agenda` | tarefa perto da meia-noite UTC cai no dia de São Paulo, recorrência no horário de SP, troca de mês |
| `chat-hermes` / `chat-hermes-falha` | passo atual e resposta final do chat, falha do modelo com "Tentar de novo", tarefa de chat ligada à conversa |
| `pages-sweep` | toda página do web abre sem erro de página, `console.error` nem requisição externa, e toda rota nova precisa entrar na lista ou nas exceções |
| `mobile-navigation` | barra inferior do celular (só no perfil `mobile`) |

Para a lista exata de títulos: `pnpm exec playwright test --config test/e2e/playwright.config.ts --list`.

## Rodar um só

O pnpm repassa flags e argumentos sem `--` (com `--` literal o Playwright ignora o filtro e roda tudo):

```bash
pnpm run test:e2e:ai test/e2e/agenda.e2e.spec.ts                       # um arquivo
pnpm run test:e2e:ai -g "near UTC midnight"                            # um cenário pelo título (trecho ou regex)
pnpm run test:e2e:ai --project=desktop test/e2e/agenda.e2e.spec.ts -g "months"   # perfil + arquivo + título
```

Cada execução faz `turbo build` e sobe `next dev`: uma por vez na máquina, nunca vitest/playwright em paralelo.

## Ordem aleatória

O Playwright não embaralha nada sozinho. `BRAID_E2E_SHUFFLE` liga o modo aleatório em `playwright.config.ts`:

```bash
BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai            # sorteia uma semente e a imprime: "[e2e] ordem aleatoria, semente N"
BRAID_E2E_SHUFFLE=1807450918 pnpm run test:e2e:ai   # repete a ordem daquela semente
BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai --workers=4   # mais workers: cenários do mesmo arquivo caem em workers diferentes
```

O que muda no modo aleatório: cada (perfil x arquivo) vira um projeto (`desktop:agenda.e2e.spec.ts`,
`mobile:agenda.e2e.spec.ts`) e os projetos saem em ordem sorteada pela semente; `fullyParallel` liga, então cada
cenário é um grupo próprio e, com mais de um worker, cenários do mesmo arquivo caem em workers diferentes, cada um com o
`beforeAll` dele (usuários novos). Como os projetos mudam de nome, para filtrar um perfil use curinga:
`--project='mobile*'`.

Limites, ditos com franqueza: não há permutação **dentro** do arquivo (o Playwright não oferece); com 1 worker (o CI),
os cenários de um arquivo seguem na ordem escrita. Dependência entre cenários do mesmo arquivo aparece quando há
mais de um worker (outro worker, outros usuários), por isso rode também com `--workers=4`.

Prova de que a suíte inteira passa em ordem aleatória (70 cenários, todas verdes): sementes 1807450918 (2 workers),
517438572 (2 workers), 1073458539 (`--workers=4`) e 1437038371 (2 workers). O modo aleatório achou um defeito de
`signedInTest`: `browser.newContext()` herda o `storageState` da fixture, então um worker que repetia o `beforeAll`
abria o login já logado como o usuário anterior (a tela de login nem aparecia); `signIn` agora começa sem sessão.

O job `e2e` do CI roda com `BRAID_E2E_SHUFFLE=1`: cada execução tem uma ordem de arquivos diferente, e a semente fica no
log do passo. Falhou numa ordem? Rode local com a semente do log e abra o rastro (abaixo).

## Orçamento de tempo

Medido em 2026-12-04 (70 cenários, desktop + mobile, build do turbo já em cache):

| Onde | Workers | Tempo |
| --- | --- | --- |
| máquina local | 2 | ~1,8 min de testes (~1m50 com subida e build) |
| máquina local, ordem aleatória | 2 e 4 | 1,8 a 2,0 min de testes (3 execuções, ver abaixo) |
| máquina local, 1 worker (como o CI) | 1 | ~2,8 min de testes (~2m50 com subida e build) |

O CI roda com 1 worker. **Faixa esperada do passo `e2e` no CI: 4 a 8 minutos** (o 1 worker local leva ~3; o runner do GitHub tem 2 vCPU e o turbo
sem cache, então conta-se 1,5x a 2,5x; o passo, com a suíte antiga de poucos cenários, levava 20 a 30 s). O passo tem `timeout-minutes: 15`
em `.github/workflows/ci.yml` (o job tem 30 min e cobre também instalação, navegador e build): passou do teto, o passo
falha em vez de o job inteiro ficar pendurado.

Se estourar (passo acima da faixa de forma repetida), nesta ordem:

1. Veja qual arquivo ou cenário engordou (o `list` mostra o tempo de cada cenário) e corte espera inútil antes de
   aceitar lentidão; prepare dados pela API (`task-api.ts`) em vez de pela tela, e evite navegar por cliques onde um
   `goto` serve (a agenda abre em "hoje" do servidor: use um dia âncora perto de hoje, não datas distantes).
2. Divida por arquivos em paralelo: `--shard=1/2` e `--shard=2/2` em dois jobs do `ci.yml` (matriz), cada um com
   `test/e2e/test-results` próprio no artefato de rastros. A suíte já é independente por arquivo (usuário por arquivo, portas
   e SQLite por execução), então o shard não pede mudança nos cenários.
3. Só depois de dividir, suba o teto do passo.

## Diagnóstico de falha pelo rastro

Cada cenário que falha deixa `trace.zip` (ações, capturas, rede e console) e `error-context.md` (a árvore de acessibilidade
na hora da falha, que costuma bastar para ver o que a tela mostrava). Onde fica o arquivo: `test/e2e/test-results/<cenário>/`
(ou, no pipeline local, `logs/<sha>/e2e-results/<cenário>/`); no CI, o artefato `playwright-traces` do job `e2e`.

```bash
pnpm exec playwright show-trace test/e2e/test-results/<cenário>/trace.zip
```

Sem ambiente gráfico, arraste o zip em <https://trace.playwright.dev>. Roteiro: (1) o log do cenário diz a linha e o que
esperava; (2) `error-context.md` mostra a página; (3) no rastro, a aba Network diz se uma chamada à API falhou e a
Console, se a página gritou; (4) reproduza só aquele cenário (seção "Rodar um só"); (5) se a falha só aparece em certa
ordem, rode com a semente do log (`BRAID_E2E_SHUFFLE=<semente>`).
