# Repository Guide

- `apps/web`: browser interface for the timeline and task management.
- `apps/mobile`: Android native app (Kotlin + Compose) that mirrors the web experience.
- `apps/api`: the HTTP API over `packages/domain`. It creates, reads and cancels agent runs (`/api/requests*`, `/api/agent-runs`) but runs no AI: the worker does. Only the auth reaches it (NetworkPolicy in the cluster; loopback only outside it, `assertLocalBind`), and it serves only a request that carries the short badge the auth signs on every forwarded request (`x-auth-badge`, `@repo/runtime/auth-badge`, 30 s, bound to person, credential, role, method and path; the apps/mcp checks it too; ADR 0070): identity comes from the badge, never from a loose header, and no valid badge is a 401.
- `apps/worker`: the `worker` Deployment, its own pod, from the same image as the API (ADR 0071; sibling of `apps/api`, neither imports the other): `agents` context (AI flows over `packages/agents`, including the loop of the general agent with its roles, MCPs, skills and codemode; the general agent has no shell and writes nothing to disk in the worker: the `coder` tools run in the box of the run's user, `apps/agent-box`) and `domain` context (deterministic jobs over `packages/domain`), one folder per feature. in production the `migrate` initContainer of the API pod is the only place that runs `scripts/db/migrate.cjs` (`app.db`, then `agents.db`): the deploy stops the worker before and starts it after the API is ready; the worker writes the free-use offer (`FREE_MODEL`, `FREE_REQUEST_LIMIT`) to `agents.db` and the API reads it from there, never from its environment; see `docs/runbook/worker.md`; the agent runs (create, SSE, cancel) are in `docs/runbook/agent-runs.md`.
- `apps/agent-box`: the box of the `coder` role (ADR 0050, ADR 0057): an MCP server over streamable HTTP (`POST /mcp`) that only runs the tools that need isolation (`read` with images, `write`, `edit`, `bash`, `grep`, `find`, `ls`, the browser, `browser_*`, and, with a screen, the whole screen, `desktop_*`, from the pinned `agent-desktop`). In the cloud the box is the person's **computer** (ADR 0065): Xvfb, openbox, D-Bus with the accessibility tree and one visible, always open Chromium that `browser_*` drives, one run at a time on the screen, with `HOME` on the user's volume; in local mode there is no screen and each run has its own headless Chromium. **Every user has their own box**, bound to them: it accepts only the per-run token the auth signs (ADR 0061, destination `computer`, role `coder`) of its `AGENT_BOX_OWNER_USER_ID`, verified with the auth's JWKS (`AGENT_BOX_AUTH_JWKS_URL`); it holds no secret of its own. In the cloud (`AGENT_BOX_MODE=container`) it keeps one workspace folder per project (`WORKSPACE_ROOT/<projectId>`); on the owner's computer (`AGENT_BOX_MODE=local`, what `pnpm dev` starts) it has full access from `AGENT_BOX_LOCAL_ROOT`. The loop of the agent runs in the worker, which asks the auth to wake the computer of the run's user (ADR 0064; in local mode, the box of `AGENT_LOCAL_BOX_URL`), uses the address the auth answers and calls it with the per-run token the auth signs. Both browsers go out through a filter proxy that refuses internal addresses (`@repo/runtime/filter-proxy`); the Chromium sandbox is on outside the container. In the cluster a box reaches nothing but the egress proxy (ADR 0084: no internet, no DNS): terminal, git, package managers, browser and the box process go through it (`AGENT_BOX_EGRESS_PROXY`), and it accepts only `CONNECT` on 443 to the names in `EGRESS_ALLOWED_HOSTS` (`ops/production/box-controller.yaml`). Each run has its own terminal `HOME`, and what it leaves running ends with it. A journal per call (`idempotency-key: <runId>:<toolCallId>`) makes a repeated call return the first result; a run owns a workspace at a time (`AGENT_BOX_IDLE_MS`, `AGENT_BOX_MAX_RUNS`); `POST /v1/runs/self/cancel|release` and `GET /v1/workspace/instructions` are the control routes. `GET /v1/screen` shows the screen (the box drops mouse and keyboard of every connection but the one the person took control with, while the agent's screen tools wait; ADR 0065), with its own credential, which the auth signs (`@repo/runtime/local-bind` (`assertLocalBind`: outside the cluster `apps/api` and `apps/mcp` listen only on loopback), and `@repo/runtime/screen-token`: person, computer, purpose "screen", one minute; verified with the same JWKS), which cannot call tools and is not opened by a run or session token; it is the only box route `apps/api` calls, and the API only passes the credential on (it holds no screen secret). It never imports `@repo/agents`, the pi, the domain or another app (`test/arquitetura`). See `docs/runbook/agent-box.md`.
- `apps/box-controller`: the place where the box of each user runs (ADR 0057, ADR 0064): a contract of five operations (`ensure`, `wake`, `pause`, `delete`, `address`), implemented over Kubernetes (`POST /v1/boxes/<operation>`, signed by the auth: `@repo/runtime/auth-box-request`; no shared secret, no bearer). The auth keeps the state of each box and the maximum awake (`AGENT_BOX_MAX_AWAKE`, migrations `0003` and `0004`) and is its only caller. The controller applies and deletes that user's Secret, volume, Deployment and Service in the `braid-boxes` namespace. It is the only process with Kubernetes credentials, and only for those four kinds there. Its image also runs the egress proxy of the boxes (`src/egress-proxy.ts`, its own Deployment in `braid-boxes`, no credential). Production: `ops/production/box-controller.yaml`, applied by the release with both images; `ops/production/check-computers.sh` checks it on the VPS.
- `packages/agents`: the agents runtime and `agents.db` (runs, update log, jobs, conversations, schedules). `@repo/agents/store` and `@repo/agents/catalog` are pi-free and are the only imports `apps/api` makes; the pi parts are loaded by `apps/worker` only (ADR 0039). `@repo/agents/runtime` (the loop, no database) is the worker's: `apps/agent-box` imports nothing from this package.
- `packages/runtime`: logger, root `.env` loading and the lifecycle sweeper clock, shared by `apps/api` and `apps/worker`; `@repo/runtime/content-frame` (the content frame and its rule, ADR 0080, no dependencies; the only import path) by `packages/agents`, `apps/worker` and `apps/mcp`; `@repo/runtime/auth-run-token` (verify the per-run token the auth signs, ADR 0061, no dependencies) by `apps/auth`, `apps/mcp`, `apps/worker` and `apps/agent-box`, `@repo/runtime/ssrf-guard` (the public-address check) by `packages/agents` and the box, `@repo/runtime/filter-proxy` (the egress proxy that applies it) by the box and by the egress proxy of `apps/box-controller`, `@repo/runtime/auth-box-request` (verify the auth-signed request to the controller) by `apps/box-controller`, `@repo/runtime/user-box` (the name and address of each user's box) by the worker, the box, `apps/box-controller` and `apps/api`, and `@repo/runtime/screen-token` (verify the screen credential the auth signs, ADR 0065, no dependencies) by `apps/auth`, `apps/api` (the header name) and the box.
- `packages/agent-files`: the skill/agent markdown folder (`AGENT_FILES_DIR`, ADR 0005): list, read, backup-before-write, restore, confined to the folder (no symlinks, no `..`). Filesystem only, no DB, no `@repo/domain`, `@repo/agents` or pi; `apps/api` (routes, artifact reconciler) and `apps/worker` (the `agent-file-edit` run) both import it.
- `packages/routing` (chat routing and the fast database path commands, both by the cheap cloud model, spec #432) and `packages/voice` (spoken phrase to command): pure packages, no DB, no `@repo/domain`, `@repo/agents` or pi; they take injected ports and the worker calls them. Enforced by `test/arquitetura`. The same cheap model checks everything that comes from outside for prompt injection before the general agent reads it (`apps/worker/src/agents/injection-guard`, ADR 0062); nothing turns it off.
- `packages/sanitizer` (#446): the sensitive-data check by patterns, no model (`sanitize` refuses, `maskSensitiveData` hides for logs; `maskSecrets`/`sanitizeEntry` take only known-format secrets out of the run records, the logs and the compaction request, and the update log accepts only what they produce, #540, `docs/runbook/agent-runs.md`). No dependency, no Node, no network; `apps/api` runs it in every route that creates an agent request, before anything is written (`apps/api/src/api-core/requests/sensitive-data`), and the worker runs it again before any external call, in every handler that takes a person's text to a model. A new route or handler of that kind calls it first (`apps/worker/src/agents/sensitive-data`). Enforced by `test/arquitetura`.
- `packages/vault`: the cipher of the vault (ADR 0066): HPKE (RFC 9180) over `node:crypto`, with `@repo/vault/seal` (the only entry `apps/api` imports) and `@repo/vault/open` (`apps/worker` only; `VAULT_PRIVATE_KEY` reaches only the worker). `pnpm vault:keygen` writes a new pair. No DB, no network, no other package; enforced by `test/arquitetura`.
- `packages/claude-code`: the Claude Code of the subscription (ADR 0037): `ClaudeCodeAgent`, the `initialize` probe and the child-process env over the Agent SDK (ESM only, loaded by `await import`); used by `apps/api` (model options, `/model/claude-code/commands`) and `apps/worker` (the `claude_code` provider turn). No `@repo/domain`, `@repo/agents`, DB or pi; enforced by `test/arquitetura`.
- `packages/generative-ui`: `./view` builds the screen of an artifact in JSON blocks (`ArtifactView`, ADR 0074), called by `apps/api` on read and drawn by a translator in each app (`apps/web/src/components/artifact-view`, Compose, `ViewBlock.qml`): a new block needs all three, and new UI starts from these blocks. The root is the screens the agent draws inside a chat answer (ADR 0073, OpenUI Lang): the component vocabulary, the prompt section and `splitAnswer`. Pure, no DB, Node, React or pi (enforced by `test/arquitetura`); `apps/worker` takes the prompt, `apps/web` binds each component to its own drawing and `apps/mobile` ports the reader (fixture `generative-ui`). A new component needs all three.
- `packages/domain`: entities, business rules, migrations and SQLite persistence of `app.db` (projects, tasks of people, artifacts and the artifact types a person creates). It never imports `apps/api` or an agents package.
- `apps/auth`: identity gateway handling sign-in, sessions, access, and roles.
- `apps/local-models`: the program ("Candeia Modelos") the web installs on the person's computer (Linux x86_64) to run local models without the desktop app (ADR 0100): one Node bundle, no screen, that does the computer's side of `packages/contracts/src/machines.ts` (reports, downloads, deletes, takes the orders, runs `llama-server`) through `/api/local-models/<machineId>` with its own device key (`local-models:run`). It imports only `@repo/contracts` (`test/arquitetura`). `apps/web` serves it and its `install.sh` from `public/local-models` (generated by `apps/web/scripts/copy-local-models.mjs`, never committed). The desktop app is the other client of the same contract: a change in one needs the other. See its README.
- `apps/transcriber`: local transcription service (systemd user service on the home computer); fetches YouTube transcription requests from production and from every local checkout that has its own key (ADR 0029), runs `yt-dlp`, whisper.cpp and pyannote, and delivers the result. Not part of `pnpm dev`.
- `apps/extension`: Chrome extension that saves the open page, as markdown, into the day's "Leitura diária" task.
- `apps/desktop`: native desktop app `candeia` for Linux Mint 22 and Omarchy (C++ / Qt Quick, CMake; not a pnpm package: `bin/build`, `bin/test` and `bin/package` inside the folder, see its README). On Mint it uses the design system's tokens (`src/braidtokens.h`, generated from `packages/theme` by `pnpm generate:desktop-tokens`), on Omarchy the system's theme: threads, the person's tasks, agenda and artifacts, signed in against the auth gateway.
- `packages/contracts`: shared data contracts and types.
- `packages/normalization`: shared TypeScript and Biome normalization rules (`@repo/normalization`) exported to every package/app.
- `packages/timeline`: shared date windows, grouping, and timeline calculations.
- `packages/theme`: shared visual tokens, colors and motion. `src/motion.ts` holds every shared transition time plus `MOTION_SCALE`, the one knob for all transitions on web and Android; `pnpm generate:motion` writes `apps/web/src/styles/motion.css` and the app's `Motion.kt`.

In the cluster every pod is default-deny in both directions and every container has a read-only root (ADR 0086): a new service,
or a new conversation between services, goes in `docs/rede-do-cluster.md` and in `ops/production/network-policies.template.yaml`
(a test compares them), and a folder the process writes to needs an `emptyDir` in its manifest.

A new or changed security boundary updates `docs/fronteiras-de-seguranca.md` with the test that attacks it (`test/arquitetura/fronteiras-de-seguranca.test.ts` checks the paths); the threat model is `SECURITY.md` and the data map is `DATA_HANDLING.md`.

Terms live in `CONTEXT.md`; decisions in `docs/adr`. Say "update" (`AgentRunUpdate`), never "event", outside `packages/agents` (`test/residuos` enforces it).

Use `pnpm` from the repository root. Common commands: `pnpm install`, `pnpm dev`, `pnpm build`, and `pnpm gate`.
Create an isolated worktree with `pnpm worktree:new <caminho> -b <branch>`.
Toda worktree nova parte da `origin/main` (o comando faz `git fetch origin main` e a usa
como ponto de partida quando você não passa outro commit; o hook do Claude Code faz o mesmo).
Toda criação de worktree DEVE seguir esse comando e não pode pular nenhum passo
(`scripts/worktree/provision-env.sh`): alias `<worktree>.braid.local` (Caddy +
`/etc/hosts`), `node_modules` íntegros, os bancos SQLite da própria worktree
(`.data/api.sqlite` e `.data/auth.sqlite`), migrations, usuário `admin@admin.com`
(senha `ADMIN_PASSWORD`), a chave do transcritor (ADR 0029) e servidores de dev no ar. Ao final, informe o link `https://<worktree>.braid.local:8443`.
A criação só termina com o app aberto e logado: quem rodou o comando, em qualquer momento
da conversa e qualquer que seja o provider, faz em seguida, sem esperar pedido, os passos de
"Abrir o app logado".
Para trocar o nome de uma worktree sem mover a pasta, mude `WORKTREE_SLUG` e `AUTH_WEB_APP_URL` no `.env.local` dela, rode
`pnpm worktree:hosts` e `pnpm caddy:sync` e reinicie os servidores.
Remova com `pnpm worktree:teardown <caminho>`. Pré-requisitos únicos por máquina:
`sudo bash scripts/worktree/hosts-install.sh` e `pnpm caddy:trust` (confia na CA local do
Caddy; o alias sai em HTTPS porque o navegador só libera geolocalização em origem segura).
Run development commands from the root, not from an individual app directory.

## Testes e entrega

Vários agentes dividem esta máquina. Teste só o que a alteração envolve enquanto trabalha, e tudo uma vez,
no final (`docs/runbook/bateria-e-fila.md`, ADR 0088 e 0099):

1. **A cada pedido ou correção**, só os arquivos envolvidos: `pnpm test:related <arquivos>`, mais
   `pnpm test:related:integration <arquivos>` em rota, banco ou worker, a classe do Android
   (`--tests`), o arquivo do e2e do fluxo que mudou, e `pnpm typecheck`. O pedido termina aí: diga
   que esses testes passaram e que a bateria falta.
2. **No final, `pnpm gate`**, uma vez, quando o trabalho da conversa está fechado e vai sair por push
   ou PR: em segundo plano, com tudo commitado, até sair `Bateria completa`. O `git push` recusa o
   conteúdo que não passou, seja ele uma linha ou um texto, e pular essa conferência
   (`--no-verify`) cabe só ao dono do repo. Etapa que falha se corrige, também quando a falha já
   existia antes. Sem como passar, diga ao usuário qual etapa falta e por quê.

Subagente ou tarefa delegada fica no passo 1.
Use os scripts do `pnpm`: eles entram na fila da máquina, e `[fila] aguardando` é espera normal.
Rode uma suíte por vez. Se a tarefa não usa o app, pare os servidores com `pnpm worktree:stop-dev`: cada app aberto ocupa
até 2 GB. Sem uso por 30 minutos ele para sozinho, e `pnpm app:open` o sobe de novo.

## Abrir o app logado

1. Na pasta da worktree (`cd <caminho>`, mesmo que a sessão esteja na principal), siga
   `.agents/skills/abrir-app/SKILL.md`. Faça isso **antes** de mover a sessão para a
   worktree (no opencode, `session.move`): as ferramentas `preview_*` do T3 Code podem não
   reconectar depois da mudança.
2. Confirmado o login, apague `.agents/runtime/abrir-app-pendente` da worktree.
3. Informe o `APP_URL` (`localhost`), onde a sessão está aberta, e o
   `https://<WORKTREE_SLUG>.braid.local:8443`, que é outra origem e pede login.

Este é o pedido do dono do repo para usar o navegador interno. Sem navegador interno na
sessão, informe os links, diga que o login não foi feito e mantenha o arquivo. Subagente ou
tarefa delegada deixa estes passos com quem o chamou.

## Worktrees criadas pelo T3 Code

O T3 Code cria a worktree sozinho, sem os hooks do Claude Code. Para ela, o passo
obrigatório é `bash scripts/worktree/t3-setup.sh`, que cumpre os mesmos itens acima.
O `t3.json` declara essa ação (roda na criação da worktree, com `async` desligado, e
segura o agente até terminar), a que encerra a aplicação quando a conversa é
encerrada e a que publica o Android no mesmo momento (`--request` no
`android-release.mjs`; ver "Versão automática" em `docs/mobile-release.md`). Elas só valem depois de importadas, uma vez, nas ações do T3 com o escopo
deste projeto (Settings → Projects → Actions; o botão "Import scripts" só aparece com o
projeto escolhido no topo, nunca em "All projects"): no escopo global, a falta do script
faria falhar a criação de conversas com worktree nos outros projetos.

**No começo da conversa, numa worktree que não é a principal**, qualquer que seja o
provider:

1. Sem `WORKTREE_SLUG` no `.env.local`, rode `bash scripts/worktree/t3-setup.sh` e
   espere terminar com sucesso.
2. Se existir `.agents/runtime/abrir-app-pendente`, faça os passos de "Abrir o app
   logado" antes de atender o pedido.

Subagente ou tarefa delegada deixa os dois passos com quem o chamou.

## Worktrees no Antigravity

O Antigravity não tem eventos `WorktreeCreate`/`WorktreeRemove` em `hooks.json`. A
integração usa:

- `.agents/hooks.json` (`SessionStart` → `scripts/worktree/antigravity-hook-session-start.sh`):
  ao abrir uma sessão numa worktree que não é a principal, injeta instruções para rodar
  `bash scripts/worktree/t3-setup.sh` (se faltar `WORKTREE_SLUG` no `.env.local`) e abrir o
  app logado via subagente `browser` (`.agents/skills/abrir-app/SKILL.md`).
- Criação manual: `pnpm worktree:new <caminho> -b <branch>` seguido de "Abrir o app logado".
- Encerramento: `pnpm worktree:teardown <caminho>` (ou `pnpm worktree:stop-dev` só para os
  servidores), além da limpeza automática de PRs encerradas (`braid-pr-cleanup.timer`).

## Limpeza de worktrees com PR encerrada

`pnpm worktree:pr-cleanup:install` (uma vez por máquina, na principal) liga um timer de
usuário do systemd que roda `scripts/worktree/pr-cleanup.mjs` a cada 5 minutos. Quando o
commit atual de uma worktree é o último de uma PR fechada ou com merge, ele encerra a
aplicação dela e, se não houver mudança não commitada, chat aberto nem processo
na pasta, remove a worktree (os bancos SQLite saem junto) e apaga a branch do PR: a
local sempre, a remota só depois de merge (num PR fechado sem merge os commits só
existem nela).
`pnpm worktree:pr-cleanup --dry-run` mostra o que faria. No app do Claude o chat deixa de
contar quando é arquivado (opção "Auto-archive sessions when their pull request closes");
no T3 Code, quando a conversa é encerrada (settle), arquivada ou apagada. Os testes são
`pnpm worktree:test`.

Quando uma rodada do timer remove alguma worktree, ela dispara o serviço
`braid-android-release`, que publica no Drive uma versão nova do Android a partir da
`origin/main`; detalhes em "Versão automática" de `docs/mobile-release.md`.

## Paridade web ↔ mobile

O app Android (`apps/mobile`) repercute a experiência mobile do web
(`apps/web`). Toda mudança visível ao usuário em `apps/web` — tela, fluxo,
campo, texto, cor ou comportamento — precisa da mudança equivalente em
`apps/mobile`, no mesmo PR ou num PR vinculado, e de uma linha atualizada em
`docs/mobile-parity.md`.

Mudanças em `packages/contracts` ou `packages/theme` são conferidas pelos testes de
contrato do mobile, que o `pnpm gate` sempre roda: o GitHub não roda testes e o pipeline
local só testa a `main` depois do merge.

O CI roda o job `mobile` (lint e APK de debug como artifact `braid-mobile-debug`; **sem testes**: nenhum teste roda no
GitHub, ver `docs/runbook/pipeline-local.md`) nos pull requests que mudam `apps/mobile`,
`packages/contracts`, `packages/timeline`, `packages/theme`, `packages/generative-ui`, `scripts/mobile` ou o que o
gerador de fixtures importa do web (`apps/web/src/lib/**`, as pastas de
componentes `agenda`, `detail`, `generative-ui`, `hub`, `marks`, `notes`, `shell`, `task-detail`, `tasks` e `ui`, e
`styles/globals.css`). Acrescentar um import de outra pasta do web em
`scripts/mobile` pede acrescentá-la ao filtro `changes` de `.github/workflows/ci.yml`.
Os demais jobs do monorepo excluem `@repo/mobile`.

Para qualquer mudança em `apps/mobile`, carregue `.agents/skills/kotlin-android/SKILL.md`;
ela documenta as camadas, o procedimento de paridade e a validação Android.
