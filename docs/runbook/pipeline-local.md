# Pipeline local: testes, app e deploy a partir do computador de casa

Roda na máquina de desenvolvimento o que o GitHub Actions faz (`ci.yml` e `deploy-production.yml`) e acrescenta o
que o Actions não faz: biome bloqueante, testes de integração, testes do mobile, publicação do APK no Drive e
build da extensão. O deploy continua sendo o `braid-deploy` da VPS (`ops/production/braid-deploy-wrapper.sh`);
o pipeline só o dispara por SSH, com o commit exato que testou.

## O que roda e em que ordem

Cada grupo só começa quando o anterior passou; dentro do grupo as etapas rodam juntas, e a primeira falha derruba
as outras (inclusive os workers do vitest e do gradle).

| Grupo | Etapas |
| --- | --- |
| 1 | `pnpm lint` (biome), `pnpm typecheck`; e, só se o mobile mudou, `lint` e `test` de `@repo/mobile` |
| 2 | testes unitários (`test:unit:log`, com `--maxWorkers`) e o build (`turbo run build`) |
| 3 | testes de integração (`test:integration:log`) |
| 4 | e2e (`test:e2e`, reporter `list`) |

Os logs mostram cada teste: `unit` e `integration` usam o reporter `verbose` do vitest (uma linha por teste, mais
o resumo de arquivos, testes e tempo; o `console.log` dos testes fica de fora) e o `e2e`, o `list` do Playwright.
O e2e mostra uma linha por teste, com o nome (`✓`/`✘`, arquivo e título), tanto no log do pipeline quanto no painel.
Os scripts `:ai` (só `Tests pass`) continuam para agentes e para o CI, mas o pipeline não os usa. O passo do mobile
termina com um resumo por classe (`mobile-summary.mjs`, lendo os XML do gradle); se o gradle reaproveitou o resultado
(`testDebugUnitTest UP-TO-DATE`, porque nada do mobile mudou desde a última execução), o resumo diz isso. `lint`,
`typecheck` e `build` passam pelo turbo e, em cache, só reaproveitam o log da vez anterior (`cache hit, replaying logs`).

### Perfis do e2e: desktop e celular

O e2e tem dois projetos do Playwright (`test/e2e/playwright.config.ts`). `desktop` roda a suíte inteira, menos os
cenários marcados `@mobile-only`. `mobile` (janela 390x844, `isMobile` e toque) roda só os cenários marcados com a tag
`@mobile` ou `@mobile-only`: criar, abrir e editar tarefa, a agenda e a barra inferior de navegação. O `test:e2e` do
pipeline e do CI roda os dois, e o `list` mostra o projeto antes de cada teste (`[mobile] › arquivo › título`). Para
rodar só um perfil, o pnpm repassa a flag sem `--` (com `--` literal o Playwright ignora o filtro e roda tudo):

```bash
pnpm run test:e2e:ai --project=mobile
pnpm run test:e2e:ai --project=desktop
```

Marcar um cenário para o celular: `test("título", { tag: "@mobile" }, async (...) => ...)`; o título não muda e o
perfil `desktop` continua rodando o cenário. Cenário que só faz sentido no celular leva `@mobile-only` (não roda no
`desktop`). Cada perfil cria os próprios usuários por arquivo, então os dois podem rodar na mesma execução.

Cenários por arquivo, ordem aleatória, orçamento de tempo e diagnóstico: `docs/runbook/e2e.md`.

### Rastro do Playwright (trace) quando o e2e falha

Cada teste do e2e que falha deixa um `trace.zip` (ações, capturas, rede e console, para diagnosticar sem rodar de
novo). O pipeline os grava em `<git-common-dir>/braid-pipeline/logs/<sha>/e2e-results/<teste>/trace.zip`
(a pasta de logs do commit, `.git/braid-pipeline/logs/<sha>/` na principal), fora do git e fora do clone de trabalho. O fim do log da
etapa `e2e`, que o painel mostra, lista os arquivos e o comando para abri-los:

```bash
pnpm exec playwright show-trace <arquivo trace.zip>
```

O comando abre uma janela e precisa de ambiente gráfico. Sem ele, o mesmo arquivo abre em
<https://trace.playwright.dev> (arrastar o zip; o arquivo é lido no próprio navegador). Se a falha veio antes de
algum teste rodar (subida dos serviços do e2e), o log diz que não há `trace.zip` e o erro está no próprio log.
Fora do pipeline o rastro fica em `test/e2e/test-results/` (ignorado pelo git); no CI, o job `e2e` sobe a pasta
como artefato `playwright-traces` (7 dias) quando falha. A pasta de uma execução some quando o mesmo commit é
executado de novo.

Passando tudo, rodam juntos:

- **Deploy:** `ssh <host> sudo -n /opt/braid/bin/braid-deploy <sha>`, o mesmo comando do Actions.
- **APK:** `scripts/worktree/android-release.mjs`, que só gera e envia ao Drive se o app mudou desde o último APK
  publicado (`apps/mobile`, `packages/contracts`, `theme`, `timeline`). Roda em paralelo com o deploy.
- **Extensão:** compila se `apps/extension` ou `packages/contracts` mudaram e copia o resultado para
  `apps/extension/dist` da principal, se a pasta existir. O Chrome não recarrega sozinho: abra
  `chrome://extensions` e clique em recarregar no cartão da extensão.

Falha nos grupos 1 a 4 impede tudo (nada é publicado nem implantado e o commit fica marcado como falho, para o
timer não repetir até a main mudar). Falha no APK ou na extensão é só aviso; falha no deploy encerra com erro.

Falha de **compilação do Kotlin** no mobile não derruba o pipeline de primeira: o clone pula de commit em commit e o
cache incremental do Kotlin às vezes fica velho (o gradle acusa "Unresolved reference" em arquivo que existe). O
`mobile.sh` roda `./gradlew clean` e repete UMA vez; código quebrado de verdade falha igual na segunda.

Os testes do mobile entram quando algum arquivo mudou desde o último deploy numa das pastas do filtro `changes` de
`ci.yml` (inclui as pastas do web que o gerador de fixtures importa). Sem deploy anterior, tudo roda.

## Usar

```bash
pnpm pipeline --dry-run     # mostra o plano e o comando de deploy, sem rodar nada
pnpm pipeline --gate-only   # só os testes
pnpm pipeline --no-deploy   # testes + APK + extensão, sem deploy
pnpm pipeline --no-app      # testes + deploy, sem APK nem extensão
pnpm pipeline               # tudo, para o commit da origin/main
pnpm pipeline --sha <sha>   # um commit específico que esteja na origin/main
```

Roda num clone próprio (`~/.local/share/braid/pipeline`), sempre a partir da `origin/main`: o que está na sua
pasta de trabalho não entra. Uma execução por vez na máquina (`flock`). Logs de cada etapa (e o `run.json` do painel) ficam em
`<git-common-dir>/braid-pipeline/logs/<sha>/`; o último commit implantado, em `braid-pipeline/implantado`.

Variáveis: `BRAID_DEPLOY_HOST` (padrão `braid-deploy`, um `Host` do `~/.ssh/config` que entra como `gha-deploy`), `BRAID_PIPELINE_WORKERS`
(workers do vitest, padrão 4; cada um chega a 2–4 GB), `BRAID_PIPELINE_DIR`.

## Painel local

Quando uma execução de verdade começa (não em `--dry-run`, e não quando o timer olha a `origin/main` e não há
commit novo), o pipeline garante um painel no ar e o abre no navegador: <http://127.0.0.1:4747/>. Ele mostra a
execução como a página do GitHub Actions: o commit e o status geral, os grupos de etapas (preparação, verificações,
unit e build, integração, e2e, publicação e deploy), cada etapa com status e duração, e o log da etapa escolhida em
tempo real, com as cores do terminal. A etapa que falhou (ou a que está rodando) vem selecionada sozinha; ao clicar
em outra, o painel respeita a escolha até você usar "Seguir automaticamente". Rolar para cima pausa o
acompanhamento do final do log ("Ir para o final" volta). As execuções recentes ficam listadas na lateral, com a duração
de cada uma e a mais recente marcada; o painel avisa quando uma etapa não tem log e quando o começo de um log
muito longo saiu da tela.

- **Só leitura e só local.** Responde apenas em `127.0.0.1` (recusa outro `Host`), não tem nenhuma ação.
- **Não atrapalha o deploy.** O painel é um processo separado (`viewer-cli.mjs`): não segura a trava de execução
  única e sobrevive ao fim do pipeline. Se ele não subir (porta ocupada, sem navegador, sem ambiente gráfico), o
  pipeline só registra um aviso e segue. O endereço sai sempre no `journalctl --user -u braid-pipeline`.
  No serviço do systemd o painel vira a unidade transiente `braid-pipeline-painel`, para não morrer junto com o
  serviço.
- **Encerra sozinho** depois de 30 minutos sem cliente conectado e sem execução rodando. Um painel já aberto é
  reaproveitado pela execução seguinte (a página passa sozinha para a mais nova, se você não fixou uma com `?run=`),
  e o navegador só é aberto de novo se ninguém estiver olhando (nenhum stream aberto e nenhuma página que tenha
  consultado o painel nos últimos ~10 s; uma página aberta, mesmo numa execução já terminada, conta).
- **Execução interrompida.** Se o processo do pipeline morreu no meio (queda, reinício da máquina), a execução
  aparece como "interrompida" em vez de ficar rodando para sempre.
- **De onde vem.** Cada execução grava `logs/<sha>/run.json` (status de cada etapa, horários, o resultado final) ao
  lado dos `.log`; a instalação das dependências agora tem log próprio (`install.log`). O painel só lê esses arquivos.

Variáveis: `BRAID_PIPELINE_UI_PORT` (porta, padrão 4747), `BRAID_PIPELINE_OPEN=0` (não abre o navegador),
`BRAID_PIPELINE_UI_IDLE_MINUTES` (ociosidade até encerrar, padrão 30). Para subir o painel à mão:
`node scripts/pipeline/viewer-cli.mjs --state-dir <git-common-dir>/braid-pipeline --port 4747`.

## Automático

```bash
pnpm pipeline:install            # instala o serviço e o timer, desligados
pnpm pipeline:install --ativar   # liga o timer: a cada 2 minutos olha a origin/main
```

O serviço roda o `run.sh` do clone do pipeline (`~/.local/share/braid/pipeline`, sempre a `origin/main`), não o da
sua pasta de trabalho: o que estiver checado na principal não decide o que vai para produção. A principal só
empresta o `.git` (estado, URL do origin), o `release.env` do app e a pasta da extensão, e chega ao serviço em
`BRAID_MAIN_ROOT`. Uma atualização do próprio pipeline vale a partir da execução seguinte, porque cada execução
começa no código que o clone tinha.

Com o timer ligado, **todo commit novo na `origin/main` que passa nos testes é implantado em produção sem
confirmação**, como no Actions. O serviço tem `MemoryHigh=22G`/`MemoryMax=26G` e `Nice=10`. Log:
`journalctl --user -u braid-pipeline`. Desligar: `pnpm pipeline:install --uninstall`.

## Convivência com o GitHub Actions

O `deploy-production.yml` não reage mais ao push na `main`: só roda por `workflow_dispatch` (Actions > Run
workflow), como caminho manual se a máquina de casa estiver fora do ar. Assim o timer é o único que implanta cada
commit. O `ci.yml` continua em pull request, e o `deploy-production.yml` ainda o reaproveita nesse disparo manual.

## Pré-requisitos desta máquina

- **Acesso de deploy, uma vez por máquina:** `pnpm pipeline:bootstrap`. Gera a chave dedicada
  `~/.ssh/braid-pipeline-deploy`, cria o `Host braid-deploy` no `~/.ssh/config` (`User gha-deploy`) e autoriza a chave
  na VPS. Esse é o único passo que pede a **sua senha de `sudo` na VPS**: escrever no `authorized_keys` do
  `gha-deploy` exige root, e o seu usuário normal pede senha no `sudo`; o `gha-deploy` tem `NOPASSWD` só para o
  `braid-deploy` (`docs/runbook/deploy-inicial-cicd.md`). A chave entra com o mesmo comando forçado da chave do
  Actions (`restrict,command="/opt/braid/bin/ssh-deploy-entry"`): só aceita `sudo -n /opt/braid/bin/braid-deploy
  <sha de 40 hex>` e não abre shell. É idempotente, e `pnpm pipeline:bootstrap --check` só testa se já funciona.
  Para testar só o deploy, sem publicar o APK: `pnpm pipeline --no-app`.
- `rclone` com o remote `gdrive` e `apps/mobile/.secrets/release.env` na principal (veja `docs/mobile-release.md`).
- Android SDK em `~/Android/Sdk` (ou `ANDROID_HOME`) e Java 21, para os testes do mobile.
- Chromium do Playwright: `pnpm exec playwright install chromium`.
