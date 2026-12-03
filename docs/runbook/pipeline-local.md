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
| 2 | testes unitários (`test:unit:ai`, com `--maxWorkers`) e o build (`turbo run build`) |
| 3 | testes de integração (`test:integration:ai`) |
| 4 | e2e (`test:e2e:ai`) |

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
pasta de trabalho não entra. Uma execução por vez na máquina (`flock`). Logs de cada etapa ficam em
`<git-common-dir>/braid-pipeline/logs/<sha>/`; o último commit implantado, em `braid-pipeline/implantado`.

Variáveis: `BRAID_DEPLOY_HOST` (padrão `braid-deploy`, um `Host` do `~/.ssh/config` que entra como `gha-deploy`), `BRAID_PIPELINE_WORKERS`
(workers do vitest, padrão 4; cada um chega a 2–4 GB), `BRAID_PIPELINE_DIR`.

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
