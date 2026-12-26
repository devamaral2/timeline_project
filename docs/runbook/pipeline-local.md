# Pipeline local: testes, app e deploy a partir do computador de casa

Roda na máquina de desenvolvimento os testes e o deploy. O GitHub Actions (`ci.yml`) só confere lint, tipos, build e o
APK de debug do mobile; **nenhum teste roda lá**: unitários, integração, e2e, testes do mobile e testes dos scripts
de deploy rodam só aqui. O pipeline ainda acrescenta o biome bloqueante, a publicação do APK no Drive e o build da
extensão. O deploy continua sendo o `braid-deploy` da VPS (`ops/production/braid-deploy-wrapper.sh`);
o pipeline só o dispara por SSH, com o commit exato que testou.

## O que roda e em que ordem

Cada grupo só começa quando o anterior passou; dentro do grupo as etapas rodam juntas, e a primeira falha derruba
as outras (inclusive os workers do vitest e do gradle). As etapas pesadas esperam vaga na mesma fila dos agentes
([bateria-e-fila](bateria-e-fila.md)): com a máquina ocupada, o log da etapa começa com `[fila]`.

| Grupo | Etapas |
| --- | --- |
| 1 | `pnpm lint` (biome), `pnpm typecheck`, `ops` (testes dos scripts de deploy, `ops:test`); e, só se o mobile mudou, `lint` e `test` de `@repo/mobile` |
| 2 | testes unitários (`test:unit:log`, com `--maxWorkers`) e o build (`turbo run build`) |
| 3 | testes de integração (`test:integration:log`) |
| 4 | e2e (`test:e2e`, reporter `list`) |

Os logs mostram cada teste: `unit` e `integration` usam o reporter `verbose` do vitest (uma linha por teste, mais
o resumo de arquivos, testes e tempo; o `console.log` dos testes fica de fora) e o `e2e`, o `list` do Playwright.
O e2e mostra uma linha por teste, com o nome (`✓`/`✘`, arquivo e título), tanto no log do pipeline quanto no painel.
Os scripts `:ai` (só `Tests pass`) continuam para agentes, mas o pipeline não os usa. O passo do mobile
termina com um resumo por classe (`mobile-summary.mjs`, lendo os XML do gradle); se o gradle reaproveitou o resultado
(`testDebugUnitTest UP-TO-DATE`, porque nada do mobile mudou desde a última execução), o resumo diz isso. `lint`,
`typecheck` e `build` passam pelo turbo e, em cache, só reaproveitam o log da vez anterior (`cache hit, replaying logs`).

### e2e: perfis, cenários e rastro

O passo `e2e` roda os perfis `desktop` e `mobile` do Playwright (`pnpm run test:e2e:ai --project=mobile` roda só um) e,
quando um cenário falha, grava o `trace.zip` em `<git-common-dir>/braid-pipeline/logs/<sha>/e2e-results/<teste>/` e
lista os caminhos no fim do log da etapa (abrir: `pnpm exec playwright show-trace <arquivo trace.zip>`). Perfis,
cenários por arquivo, ordem aleatória, orçamento de tempo e diagnóstico pelo rastro: `docs/runbook/e2e.md`.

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
`ci.yml` (inclui as pastas do web que o gerador de fixtures importa; o filtro continua lá porque o job `mobile` do
CI usa o mesmo, para lint e APK de debug). Sem deploy anterior, tudo roda.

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

## Relato do deploy ao Braid

Numa execução que implanta, o pipeline conta o andamento ao Braid e a execução de deploy (ADR 0031, ADR 0043: uma execução `deploy` do `agents.db`, que a tela
de Execuções abre em `/execucoes/<id>`) sobe e se atualiza
sozinha: é criada no começo da execução, acompanha cada transição de etapa e termina `succeeded` ou `failed` (`failed` com a fase `interrupted` quando o relato para). O relato
é só um espelho: nunca atrasa, derruba nem muda o resultado ou o código de saída do pipeline.

- **Quando liga.** Só em execução que implanta e quando existe o par endereço da API mais chave de dispositivo.
  Não liga em `--dry-run`, `--gate-only`, `--no-deploy` nem na volta do timer sem commit novo. Cada execução tem
  identidade própria (um UUID, não o commit): dois deploys do mesmo commit são duas execuções.
- **O que envia.** O instantâneo da execução a cada transição de etapa e um batimento a cada 30 s, em segundo plano,
  um pedido por vez (`PUT /api/deploy-report/runs/<runId>`, corpo de até 64 KiB). Só vai o último estado: se a API
  demora, os intermediários se fundem. `5xx`, `429`, `404`, `409` e erro de rede repetem com recuo exponencial por até
  10 minutos (a API reinicia no meio do `braid-deploy`); `400` e `413` descartam aquela atualização com um aviso;
  `401` e `403` desligam o relato (a chave não vale), e `410` também: a API deu a execução como interrompida (10 minutos sem
  relato) e ela não reabre: o pipeline que volta depois de um 410 não retoma aquela execução, o relato dela fica desligado até
  o fim e a seguinte abre uma execução nova. Antes de sair, o pipeline espera o que falta enviar por até
  5 minutos (dentro do lock do pipeline: uma API do Braid fora pode adiar o próximo deploy em até esse tempo) e então desiste com um aviso no log do serviço. O log de uma execução cujo texto a retenção já apagou também
  responde `410`.
- **A chave.** Chave de dispositivo própria do pipeline, com a permissão `deploy:report`, que só abre
  `/api/deploy-report/*`. Em produção, na
  VPS: `kubectl -n braid exec deploy/auth -- node apps/auth/dist/cli/device-key.cli.js issue --email EMAIL --label "pipeline" --permission deploy:report`,
  guardada no Environment `pipeline_prod` como `DEPLOY_REPORT_DEVICE_KEY`, a única variável dele. A presença da chave
  liga o relato; o endereço é o público do gateway, versionado em `scripts/production-gateway.json`. O pipeline lê a
  chave dentro do próprio processo, com prazo de 15 s: uma queda do 1Password só desliga o relato, com um aviso, nunca
  bloqueia o deploy. O carregador usa o SDK do 1Password, que só existe depois do `pnpm install` do clone: na primeira
  execução de um clone novo o relato fica desligado (o aviso diz isso) e volta na seguinte; para tê-lo já na primeira,
  rode `pnpm install --frozen-lockfile` no clone antes de ligar o timer.
- **O acesso ao 1Password.** O pipeline roda sem ninguém para aprovar, por isso guarda no computador um acesso só dele:
  uma Service Account com leitura de `pipeline_prod` e de mais nada. Crie `~/.config/braid-pipeline/op.env`
  (`chmod 600`) com `PIPELINE_OP_SERVICE_ACCOUNT_TOKEN` e `PIPELINE_OP_ENVIRONMENT_ID`; a unidade do `install.sh` já
  aponta para ele, e a execução seguinte o usa, sem reinstalar. Não ponha esse par no arquivo que a sessão gráfica
  carrega, de onde as worktrees o leriam. Sem ele o relato fica desligado, com um aviso: o par sem prefixo
  (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`), do Environment único antigo, não vale mais. Conferir, mostrando só nomes, no checkout
  principal: `( set -a; . ~/.config/braid-pipeline/op.env; ONEPASSWORD_SCOPE=pipeline-runtime pnpm secrets:check )`.
- **As etapas não veem nada disso.** Testes, build, deploy e app rodam sem nenhum par de acesso (de serviço nenhum) e
  sem as variáveis do relator e do transcritor.
- **Worktrees.** `pnpm worktree:deploy-key` gera uma chave local descartável (`.agents/runtime/deploy-key.json`, modo
  `0600`, fora do git): é a exceção à regra de segredo só no 1Password, como a chave do transcritor (ADR 0029), porque
  vale só no banco local do checkout e não serve em produção. Uma chave dada no ambiente exige o
  `DEPLOY_REPORT_API_URL` junto, e um pipeline rodado de dentro de uma worktree não lê a chave de produção nem envia a
  um endereço que não seja local.
- **Revogar.** Sem parar o transcritor: a chave, na VPS, com
  `kubectl -n braid exec deploy/auth -- node apps/auth/dist/cli/device-key.cli.js revoke --id <keyId>` (o relato se desliga no `401` e o deploy segue); o
  acesso ao 1Password, apagando a Service Account de `pipeline_prod` (a execução seguinte avisa e segue sem relato).
- **Sem a chave.** O pipeline roda como sempre, nada é enviado e o log do serviço traz um aviso com o nome da variável
  e o Environment.
- **O log das etapas.** Além do instantâneo, o relator sobe o log de cada etapa em pedaços
  (`PUT /api/deploy-report/runs/<runId>/steps/<etapa>/log`), a cada ~2 s enquanto ela roda e ao fim dela, lendo o
  arquivo de log da etapa (`logs/<sha>/<etapa>.log`) a partir do deslocamento em bytes que a API confirmou: o arquivo é a
  fonte, então uma queda de rede só atrasa, e depois dela o relator retoma do deslocamento confirmado (um 409 de buraco
  diz de onde reenviar). A fila do log é própria e ordenada, separada da do instantâneo. Cada pedaço corta na última
  linha inteira (a linha pela metade espera) e não passa de 64 KiB de texto. O instantâneo final só sai depois de o log
  inteiro subir, porque a API só o aceita com o log que ele declara; por isso a execução só vira `succeeded` depois que o
  log do `braid-deploy` chegou. Se o primeiro instantâneo não chegou, o relator registra a execução (um `running`) antes de subir qualquer log. Um arquivo de log que não abre ou não lê recua por um orçamento curto (4 tentativas, cerca de 15 s) e, sem se recuperar, descarta o log daquela etapa com um aviso. A API guarda até 1 MiB por etapa e 8 MiB por execução (começo e fim, com o corte
  marcado); o teto da execução é aproximado: a etapa que passou dele guarda no mínimo 128 KiB e as anteriores não são
  podadas. Uma operação de log que a API recusa (`400`) ou que não responde em 10 minutos descarta o log daquela etapa
  com um aviso, e o resto segue.
- **Segredos nos logs.** Antes de enviar, a chave (`bdk_...`), qualquer `Bearer <token>`, o token do 1Password e os
  valores de segredo que o 1Password carregou (as variáveis do escopo `pipeline-runtime` cujo nome diz chave, token,
  senha ou segredo) viram `***` no que sobe (mensagem do commit, conclusão, notas das etapas, o texto do log) e nos
  avisos; status, identidades e nomes de etapa nunca são alterados. Um corte forçado de linha longa não parte uma credencial
  (nem separa `Bearer` do token): o relator lê uma margem à frente e move o corte. O arquivo de log local não é alterado. A redação cobre só isso (a chave do dispositivo, o token do 1Password, `bdk_...`, `Bearer` e os valores carregados), não
  um segredo arbitrário que um comando imprima: ele sobe como está. As etapas rodam sem o 1Password, então não deveriam
  conhecê-lo.
- **Interrupção.** `SIGTERM` e `SIGINT` (`systemctl stop`, desligamento, Ctrl-C) relatam a execução como `interrupted`
  (a etapa que rodava vira `stopped`; as que não rodaram ficam `pending`, "na fila" no Braid, e não `skipped`), esvaziam o
  que falta dentro do prazo de 30 s e então saem com o próprio sinal; o primeiro sinal também cancela o trabalho (as etapas em
  andamento recebem SIGTERM e nenhuma etapa nova inicia), e um segundo sinal sai na hora. A unit gerada pelo `install.sh` tem
  `TimeoutStopSec=60`, que cobre esse prazo (reinstale com `pnpm pipeline:install` para valer). Se o computador cair sem
  avisar, a API interrompe a execução depois de 10 minutos sem relato.
- **Como desligar.** Apague `DEPLOY_REPORT_DEVICE_KEY` do Environment, ou apague `~/.config/braid-pipeline/op.env`
  (vale na execução seguinte, que avisa que está sem relato; durante a transição, o par antigo da sessão ainda é
  usado). Para revogar de vez, veja **Revogar** acima.
- **Ver o relato sem produção.** O relato só liga em execução que implanta, então o único teste de ponta a ponta contra a
  API de uma worktree roda o gate inteiro. Rode na worktree, aponte `DEPLOY_REPORT_API_URL` para o gateway Auth dela, em `http://localhost:<AUTH_PORT do .env.local>` (a chave de dispositivo é conferida por ele, não pela API; só endereço de loopback aceita `http:`, e o alias `https://<slug>.braid.local:8443` não serve porque o Node não confia na CA do Caddy sem `NODE_EXTRA_CA_CERTS`) e a chave local em
  `DEPLOY_REPORT_DEVICE_KEY` e use `BRAID_DEPLOY_HOST=x.invalid pnpm pipeline --no-app`: o deploy falha na hora (o host
  não resolve), nada vai à VPS e a execução termina `failed`. Os testes automatizados (`pnpm pipeline:test`) usam uma API
  falsa e nunca implantam.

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

O `ci.yml` **não roda mais testes**: só lint (biome), typecheck, build, e no mobile o lint e o APK de debug. Os testes
(unitários, integração, e2e, mobile e `ops`) rodam só no pipeline local. O pipeline sempre testa a `origin/main` (o
`--sha` também só aceita commit que já está nela), então **ele não testa um pull request**: um PR com `CI / validate`
verde só passou em lint, tipos e build. Quem testa o PR é a bateria (`pnpm gate`), que roda na worktree e que o
`git push` exige ([bateria-e-fila](bateria-e-fila.md)). Depois do merge, o pipeline testa o commit na `main` antes de
implantar e o marca como falho se um teste quebrar. O job `validate` mantém o nome exigido pela proteção da branch `main`.
No pull request ele também exige as checagens de segurança ([checagens-de-seguranca.md](checagens-de-seguranca.md)).

O disparo manual do `deploy-production.yml` também não testa nada: antes de disparar, rode `pnpm gate` no
checkout do commit que vai implantar.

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
