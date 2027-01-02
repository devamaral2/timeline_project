# The agent box (`apps/agent-box`)

Design: [ADR 0050](../adr/0050-laco-do-agente-no-worker-box-so-ferramentas.md), [ADR 0057](../adr/0057-um-box-por-usuario.md),
[ADR 0064](../adr/0064-contrato-do-lugar-onde-o-computador-roda.md) (where it runs), [ADR 0065](../adr/0065-tela-no-box-e-um-navegador-so.md) (the screen), specs #412 and #433. This page is what you need to run the box, to call it and to read what it keeps on disk.

**Every user has their own box** (ADR 0057): in the cloud, a container that `apps/box-controller` creates, asleep, when the user is created;
on the owner's computer, the same server in **local mode**, with full access to the owner's files. A box serves only its owner.

The box is the container where the `coder` role works. It is an **MCP server over streamable HTTP** (`POST /mcp`, no MCP session)
that only runs the tools that need isolation: `read` (text and images), `write`, `edit`, `bash`, `grep`, `find`, `ls`, the browser
(`browser_*`) and, in the box with a screen, the screen (`desktop_*`). The loop of
the agent (model calls, roles, skills, external MCPs, codemode, compaction) runs in the worker, which calls the box once per tool
call.

The box also carries **the browser of the `coder`**: the `browser_*` tools (see "The browser" below). The worker never runs a browser.

## Credential

`Authorization: Bearer <per-run token>`: the token **the auth signs** (EdDSA, `typ` `run+jwt`, `@repo/runtime/auth-run-token`,
[ADR 0061](../adr/0061-token-por-execucao-assinado-pelo-auth.md)): `sub` (the person), `run`, `role`, `prj` (project or `null`), `aud`,
`iat`, `exp` (10 minutes) and `jti`. The box verifies it with the public key of the auth and requires the destination `computer`, the
role `coder` and `sub` equal to `AGENT_BOX_OWNER_USER_ID`. The worker asks the auth for one token per run and reads it at every call,
renewing it before it expires.

**Where the key comes from**: the JWKS of the auth at `AGENT_BOX_AUTH_JWKS_URL`. In the cloud the controller puts the **public**
address of the auth there (a box reaches no internal service); in `pnpm dev` it is the auth of this machine. The box reads it at the
first verification, keeps it, and reads it again when a token names an unknown key, so rotating the signing key of the auth needs no
step on the computers. While the auth is unreachable, a box that never read the key answers `401` to everything.

No valid token is `401`: expired, another destination (the MCP of the app), a session token, another signing key. A valid token of
another person is `403 not_the_owner`; a role other than `coder` is `403`. A box without an owner does not start. Only `GET /health`
is open. The project, the run and the role of a call come from the token, never from a tool argument; a token without a project (or
with an id that is not a folder name) is a tool error.

**There is no other credential.** The previous one, a token starting with `v1.` signed with a secret derived from a master secret, left
with the shared secrets ([ADR 0070](../adr/0070-saem-os-segredos-combinados.md)): the box answers it with `401`. A box needs `AGENT_BOX_AUTH_JWKS_URL` to start.

**The requests to the controller** are signed by the auth too: header `x-braid-box-request`, a JWT `box-request+jwt` with the person,
the requested operation, audience `box-controller` and 60 seconds (`@repo/runtime/auth-box-request`). With the header the controller
verifies it (`401` when it does not hold, `403 not_what_was_signed` when the person or the operation differ) with the JWKS at
`BOX_CONTROLLER_AUTH_JWKS_URL` (inside the cluster). Without the header, or with only an `Authorization: Bearer`, the answer is `401`: the controller holds no shared secret
and starts only with `BOX_CONTROLLER_AUTH_JWKS_URL`.

## Routes

| Route | What |
| --- | --- |
| `GET /health` | `{ "ok": true }`, no credential; with a screen also `"screen": "starting"` or `"ready"` |
| `POST /mcp` | the MCP: `tools/list`, `tools/call`. One `tools/call` per request when `idempotency-key` is sent |
| `GET /v1/screen` | the screen (ADR 0065): a WebSocket (RFB, and control messages in text frames) or, without upgrade, `{ "screen": "starting" \| "ready" }`. Takes the **screen credential**, not a run token. See "Ver a tela pelo app" |
| `POST /v1/runs/self/cancel` | kills everything the run in the token has running (commands, what they left in the background, browser) and releases its workspace |
| `POST /v1/runs/self/release` | the run ended: the same end of its processes, and the workspace is released |
| `GET /v1/runs/self/screen` | `{ "waiting": boolean }`: a screen tool of the run is waiting for the person to give the screen back |
| `GET /v1/workspace/instructions` | `{ text, files, sections, listed, truncated }` for the `AGENTS.md` (or `CLAUDE.md`) of the repositories in the project workspace, or `204`. `?known=<path>`, repeated, leaves out the files the run already has. See "The instructions of the repositories" |

`initialize.instructions` carries the text the model should read about the tools (`WORKSPACE_INSTRUCTION`).

## The workspace

**Container mode** (`AGENT_BOX_MODE=container`, the default, the cloud box of a user): `WORKSPACE_ROOT/<projectId>`, created at the
first call. The file tools never leave it (no `..`, no symlink out, no absolute path
elsewhere). The state of the box is in `WORKSPACE_ROOT/.box/` (journal, ownership, long outputs), outside every project, so the file
tools do not reach it. **`bash` is not confined**: a command can `cd ..` into another project or into `.box`; the container is the
boundary, and the destructive-command gate (`rm -rf` outside `/tmp`, `sudo`, `git push --force`...) still applies. The container
holds only the projects of its owner.

**Local mode** (`AGENT_BOX_MODE=local`, the box on the owner's computer): full access, like a common harness. The working directory
of `bash` and of relative paths is `AGENT_BOX_LOCAL_ROOT` (default: the owner's home), and absolute paths anywhere on the machine
work. One run at a time owns the box (whatever the project). The state of the box (journal, ownership, long outputs, browser files)
goes to `AGENT_BOX_STATE_DIR` (default `$XDG_STATE_HOME/braid-agent-box` or `~/.local/state/braid-agent-box`), outside the owner's
files. The destructive-command gate still applies. Local mode turns the tools on outside a container: choosing it is the consent.

## The terminal of a run

**A home folder per run** (`src/workspace/run-home.ts`). `bash` gets `HOME=<state>/home/<hash of the run id>`, mode `0700`, without
`XDG_CONFIG_HOME` and `XDG_STATE_HOME`: what one run writes in a configuration (git, npm, gh, the shell) is not inherited by another.
It stays while the run may come back (an `ask_user` answered later, a box restart) and goes with the journal sweep. The browser
profile and the screen programs are not affected: they use the person's `HOME`. In local mode the run keeps the owner's caches and
program data (`XDG_CACHE_HOME`, `XDG_DATA_HOME`), and its `.gitconfig` only includes the owner's, so a commit has an author and a
run cannot change the owner's file. The rest of the owner's configuration (`.npmrc`, `.ssh`, `gh`) is not in the run's `HOME`; the
files are still on the machine, at their full path.

**What a run leaves running ends with the run** (`src/workspace/run-processes.ts`): at `release`, at `cancel` and when the workspace
ownership expires, the box kills the commands in flight, the process groups of the finished ones and every process with the run's mark
in its environment (`BRAID_BOX_RUN`, inherited by children, even after `setsid` or `nohup`, and found again after a box restart). The
processes of another active run are not touched. When the worker only shuts down or loses the lease it calls nothing, and the command
goes on. The mark is hygiene, not a boundary.

**Process limits.** Local mode: each command starts with `ulimit -u` = what the owner's user already runs plus 4096 (the kernel counts
per user on the whole machine). Container: `pids_limit: 4096` in `compose.yaml` (the screen uses about 220 processes and threads in
the smoke run). In k3s a pod has no field for this; it is a kubelet setting, a step of the owner on the VPS (**not tried yet**). Add the line to the
`kubelet-arg` list that `/etc/rancher/k3s/config.yaml` already has ([deploy runbook, step 6](deploy-k3s.md)), without replacing the
others, and restart with `sudo systemctl restart k3s`:

```yaml
kubelet-arg:
  - "fail-swap-on=false"
  - "pod-max-pids=4096"
```

It applies to every pod of the node. The kubelet sets the limit on the cgroup of the **pod**, so check it on the node, not from inside
a container (which shows its own cgroup): `sudo find /sys/fs/cgroup -path '*kubepods*' -name pids.max -exec grep -H . {} +` and look
for `4096` in the pod folders. A pod that was already running may need to be recreated.

The box does not set `ulimit -u` in the container: the count is per user id on the whole node, and every computer runs as 1000.

## The browser

This section is the box **without a screen** (local mode, the tests). With the screen (the cloud image) the browser is the person's:
see "A sessão gráfica" below for what changes.

The `tools/list` of the box also has the `browser_*` tools (`browser_navigate`, `browser_snapshot`, `browser_take_screenshot`,
`browser_click`, `browser_type`, `browser_evaluate`, `browser_tabs`...), from `@playwright/mcp`, **pinned to an exact version in
`apps/agent-box/package.json`** (nothing is fetched with `npx` at run time). The box wraps it; it does not expose the Playwright MCP
over HTTP. 0.0.87 can serve streamable HTTP (`--port`, one browser context per HTTP client, default `localhost` bind), but that port
would have no token, no project, no journal, no ownership and no cap: wrapping gets all of them from the box.

- One `@playwright/mcp` process (stdio, `--headless --isolated --sandbox`, behind the filter proxy, `--executable-path` = `AGENT_BOX_CHROMIUM_PATH`) **per
  run that owns the workspace**, started at the first call of a `browser_*` tool. `--isolated` keeps the profile in memory: tabs,
  cookies and storage belong to that run, and the next run of the same project starts clean.
- It works in the project folder (its `cwd` is the workspace root; it reads and writes nowhere else) and writes what it saves in
  `WORKSPACE_ROOT/<projectId>/.browser/`: screenshots (`page-<timestamp>.png`) and page snapshots (`.yml`). The result text names the
  file with a path relative to the project, and `--image-responses omit` keeps the image out of the result: the model looks at a
  screenshot with `read` (it returns the image), not twice.
- Only **public** `http(s)` pages (see "What the browser cannot open"). `file://` and paths outside the project are blocked by the
  Playwright MCP. `browser_run_code_unsafe` (it runs
  code in the Playwright process) is not offered; `bash` is the tool for that.
- The process dies at `release`, at `cancel`, when the ownership expires (`startSweeper`: every minute the box checks the ownership
  of each browser, so a run that went quiet does not keep Chromium forever) and when the box shuts down (`SIGTERM`). Chromium and its
  children go with it (the box kills what is left of the process tree).
- A call goes through the same path as the others: token, `idempotency-key` and journal (a repeated key returns the stored result),
  ownership, the cap of runs. A text longer than 2000 lines / 50 KB comes cut, with the file that has the whole text.
- If the list of tools cannot be read (the Playwright process does not start), the box offers only the seven workspace tools and
  tries again at the next run; the log has `[agent-box] sem as tools do navegador: ...`.
- Without a box the `coder` runs as `researcher`: no `browser_*` tool, and `config/mcp.json` of the worker has no `playwright`.

`AGENT_BOX_CHROMIUM_PATH`: the Chromium the browser uses. The image sets `/usr/bin/chromium` (Debian package). In `pnpm dev` on the
host set it to yours (`/usr/bin/chromium`); without it the Playwright looks for its own build, which `playwright install` of another
version may not have.

### What the browser cannot open

Both browsers (per run and the screen's) go out through a filter proxy the box starts on a loopback port
(`@repo/runtime/filter-proxy`, over the same address check as the web reading of the agent, `@repo/runtime/ssrf-guard`): loopback,
private, link-local, metadata and other reserved addresses are refused, and so are the machine's own addresses, for a navigation, a
redirect or a resource of a page, by address or by a name that resolves to one. The proxy resolves the name once and connects to the
address it checked. Chromium is started with `--proxy-bypass-list=<-loopback>` (otherwise it reaches loopback and link-local without
the proxy), WebRTC without UDP outside the proxy and QUIC off. A refusal is a `403` page ("Endereço recusado") for `http` and a
browser error for `https`, with `[agent-box] navegador: recusado <host>:<port>` in the log.

So the browser does not open a development server of the box or of the owner's computer (`localhost` included). `bash` is not behind
this filter (ADR 0057): in local mode and in the compose box a `curl` reaches what the machine reaches. In the cloud the filter is
chained into the egress proxy (next section), and `bash` goes out through that proxy too.

### The way out of a cloud box

In the cluster a box reaches **one thing only**: the egress proxy (`egress-proxy`, its own Deployment in `braid-boxes`, ADR 0084).
No internet, no DNS. The proxy accepts `CONNECT` on port 443, for the names of a list; it resolves the name once, refuses a private,
loopback, link-local or metadata address and connects to the address it checked. Plain `http`, `ssh` (`git@github.com:` included;
use the `https` URL) and other ports do not work.

Nothing to configure inside the box. The controller puts `AGENT_BOX_EGRESS_PROXY=http://10.43.0.200:3128` (the fixed `ClusterIP` of
the proxy Service) in the pod; the box hands it to the terminal as `HTTP_PROXY`, `HTTPS_PROXY` (both cases), the npm and pnpm
variables and `NODE_USE_ENV_PROXY`, uses it itself to read the JWKS of the auth, and chains the browser filter into it. A tool that
ignores the proxy variables does not get out. Local mode and `compose.yaml` have no proxy.

**The list** is `EGRESS_ALLOWED_HOSTS` of the `egress-proxy` container in `ops/production/box-controller.yaml`: names separated by
spaces or commas, either exact (`github.com`) or a suffix starting with a dot (`.githubusercontent.com`: the subdomains, not the name
itself). No `*`, no IP address, no port; an invalid entry keeps the proxy from starting and the release warns. The default has the
npm registry, PyPI, GitHub with its download, raw and page-asset (`github.githubassets.com`) domains, and `auth.<domain>`. **To change it**: edit that line, commit and
publish as always; the proxy restarts with the new list (the computers are not touched). The screen browser of the person follows
the same list, and searching from the address bar does not work (the search engine is not on it).

A refusal is a `403` whose status line and body name the destination and this setting. What each program shows: npm (`E403`) and
Python print the status line, name included; `git` prints only `CONNECT tunnel failed, response 403`; Chromium shows
`ERR_TUNNEL_CONNECTION_FAILED`. Every refusal is in the log of the proxy, with the name:

```bash
kubectl -n braid-boxes logs deploy/egress-proxy | grep recusado
```

The list does not stop data from going to the destinations on it (a push to someone else's repository, for one): see the
consequences of ADR 0084.

**Rehearsing a change** of these manifests, on any machine with Docker, without touching a real cluster:

```bash
pnpm turbo run build --filter=@repo/runtime
node ops/rehearsal/box-egress.mjs                                   # or: --antes <box-controller.yaml that is running>
```

It starts a throwaway k3s (a privileged container, fixed version in `ops/rehearsal/k3s.mjs`), proves first that its NetworkPolicy
controller blocks, builds and imports the box images, applies `box-controller.yaml`, runs `check-computers.sh` and uses a computer
through its tools: npm, pnpm, git, PyPI and the browser through the proxy, everything else refused. It needs the internet for the
real registries, takes several minutes and removes the containers, network and images it created. The auth and the other services
are stand-ins, and the image of the box trusts a test CA for the stand-in public auth.

### The sandbox of Chromium

On in local mode (and outside a container). Off in the container (`browserSandbox` in `src/config.ts`): the image as the pod runs it
(non-root, no capabilities, no new privileges, default seccomp and AppArmor) cannot create a user namespace, and Chromium does not
start ("No usable sandbox!"). The smoke test runs exactly that and fails the day it starts working. The pod is not loosened for it.
The local mode on a machine that forbids unprivileged user namespaces (Ubuntu 23.10+ with the AppArmor restriction, for a Chromium
without its own profile) makes the browser fail to start, with the same message: use the distribution's Chromium or Chrome.

## A sessão gráfica

No modo `container` a imagem liga a tela do computador (`AGENT_BOX_SCREEN=1`, ADR 0065). No modo `local` ela não existe.

**Os processos**, filhos do processo do box, cada um reiniciado sozinho quando cai (espera de 200 ms que dobra até 5 s):

| Processo | O que é | Quando cai |
| --- | --- | --- |
| `Xvfb :99` | o servidor gráfico, 1440x900, só soquete local (`-nolisten tcp`) | os outros saem e sobem de novo depois dele |
| `dbus-daemon` | o barramento da sessão (`/tmp/agent-box-screen/bus`); por ele sobe a árvore de acessibilidade (AT-SPI) | o Chromium sai e sobe de novo depois dele |
| `openbox` | o gerenciador de janelas | só ele volta |
| `chromium` | o navegador da pessoa, visível, com a depuração (CDP) em `127.0.0.1:9222` e a acessibilidade ligada; sai pelo proxy de filtragem (acima), sem o sandbox no contêiner | só ele volta, com o mesmo perfil |
| `x11vnc` | mostra o `:99` num soquete unix em `/tmp/agent-box-screen`, sem porta TCP; quem filtra mouse e teclado é o box | só ele volta; quem olhava reconecta. Não conta para o `"screen": "ready"` |

Comandos do `bash` em andamento e o diário não são tocados. O `/health` responde `200` durante a volta, com `"screen": "starting"`.
No log: `[agent-box] tela pronta em N ms` e, numa queda, `<processo> saiu; subindo de novo`.

**Pastas.** O box cria ao subir o que o pod não traz: `/tmp/.X11-unix` (o soquete do X), `/tmp/agent-box-screen`
(`XDG_RUNTIME_DIR`), `/tmp/cache` e a pasta pessoal `HOME=/workspace/.home`, **no volume**: o perfil do navegador fica em
`.home/.config/chromium-computador`. Antes de subir o Chromium, o box apaga as travas `Singleton*` do perfil (elas guardam o nome do
contêiner anterior). Ao desligar, ele fecha o navegador pelo CDP (`Browser.close`) e espera o processo sair: um `SIGTERM` (ou `SIGKILL`) no Chromium
perde os cookies ainda não gravados. A conexão CDP pode cair sem o quadro de fechamento enquanto ele sai; isso não é falha. Depois de um fechamento assim, abas e logins de sessão voltam; depois de uma queda, o Chromium pode abrir a
página inicial do Debian (`start.duckduckgo.com`) e perder os cookies dos últimos segundos. O cache HTTP fica em `/tmp/cache`; o
que os sites guardam, inclusive o `CacheStorage` de service workers, é do perfil e fica no volume.

**Ferramentas da tela.** As `browser_*` rodam com um `@playwright/mcp --cdp-endpoint` por execução, preso ao Chromium da tela:
fechar o processo (`release`, `cancel`, posse vencida) não fecha o navegador. Antes de cada chamada o box traz a aba atual do agente
para a frente. Só com a **posse da tela** (`.box/screen/`): uma execução por vez; outra recebe "A tela do computador está em uso pela
execução <runId>". Um diálogo (`alert`) deixado aberto segue as regras do Playwright MCP (`browser_handle_dialog`).

**A tela inteira** (`desktop_*`, só no box com tela): o `agent-desktop mcp` de cada execução, na versão fixada em
`apps/agent-box/package.json` (o binário nativo vem no pacote npm; o box o chama direto, sem `npx` e sem download). São até dois
processos, que leem as mesmas refs em disco: o com `--headed` (teclado e ponteiro são entrada de verdade no X) e um sem ele, só para
`desktop_click` e `desktop_right_click`, que acionam o elemento pela árvore de acessibilidade. A lista é fechada (`src/desktop/desktop-tools.ts`): observar (`desktop_snapshot`,
`desktop_find`, `desktop_get`, `desktop_screenshot`, `desktop_wait`, listas de apps e janelas, `desktop_skills_get`) e agir (foco,
abrir e fechar app, cliques, texto, teclas, seleção, rolagem, arraste). Sem sandbox, sessões, traces, notificações, clipboard e
teclas presas. Seguem o mesmo caminho das outras (token, `idempotency-key` e diário, posse da tela, teto de saída), e o processo
morre no `release`, no `cancel` e quando a posse vence (os dois). Os programas abertos pelo `desktop_launch` herdam a marca da
execução no ambiente e morrem junto no `release`, no `cancel` e no vencimento da posse, sem fechar a sessão gráfica nem os programas
que a pessoa ou outra execução abriram. `desktop_screenshot` grava o PNG da
tela inteira em `.browser/screen-<data>.png` (quem escolhe o arquivo é o box) e o modelo o vê com `read`. `desktop_launch` passa
pela mesma trava de comando destrutivo do `bash`. As leituras da tela ficam em `$HOME/.agent-desktop` (modo `0700`), no volume.

**Limites conhecidos do `agent-desktop` 1.4.1.** Numa página do Chromium, `desktop_double_click` e `desktop_hover` falham
(`sibling_overlap`, ou `POLICY_DENIED` sem `--headed`): o clique físico confere o ponto na árvore de acessibilidade, que no Chromium
tem irmãos sobrepostos. Para páginas há as `browser_*`; na tela, `desktop_mouse_click` clica na coordenada (os limites do elemento vêm
de `desktop_get`). E a imagem não pode ter `/run/systemd`: com `/run/systemd/seats` o `agent-desktop` exige `/run/user/<uid>` para a
entrada física (o Dockerfile apaga a pasta, e o teste de fumaça digita na tela).

**Captura da tela inteira** (para conferir à mão): o Xvfb mapeia a tela em `/dev/shm/agent-box-screen/Xvfb_screen0` (formato XWD),
que o teste de fumaça lê.

**Memória e tempo** (medidos em 21/12/2026 com o teste de fumaça, num Docker local de 16 CPUs, contêiner com 2 CPUs): tela pronta de
1,6 a 2,1 s depois do `docker run`; tela parada em cerca de 290 MiB pelo `docker stats` (a spec mediu 660 MB noutro desenho). O pod
pede 768 MiB, e o limite é `AGENT_BOX_MEMORY_LIMIT` do controlador. No k3s some o tempo de agendar o pod e das sondas.

## Ver a tela pelo app

Configurações > **Computador** mostra a tela do computador da própria pessoa (ADR 0065). O caminho:

1. O web pede `POST /api/computer/screen-ticket` ao auth, com a sessão: um **bilhete** de uso único, 15 s, preso ao cookie
   `braid_screen_<id>`.
2. O web abre o WebSocket `/api/computer/screen` com os subprotocolos `binary` e `bilhete.<bilhete>`. O auth troca o bilhete pela
   identidade da sessão e encaminha à API; a tela aberta cai quando a sessão, a conta ou o papel deixam de valer.
3. Na mesma troca o auth assina a **credencial da tela** (`x-auth-screen-credential`): um JWT EdDSA com a chave de assinatura do
   auth, `typ` `screen+jwt`, com a pessoa (`sub`), o computador dela (`cmp`, o `userBoxId`), a finalidade (`aud: "screen"`) e 60
   segundos (`@repo/runtime/screen-token`). A API só a repassa como `Authorization: Bearer` ao abrir `/v1/screen` no box daquela
   pessoa (`AGENT_LOCAL_BOX_URL`, ou o Service dela em `AGENT_BOX_NAMESPACE`): ela não tem segredo nenhum da tela e não assina nada.
   O box a confere com o JWKS do auth (`AGENT_BOX_AUTH_JWKS_URL`, o mesmo do token por execução): vencida, de outra finalidade, de
   outra chave ou um token de execução são `401`; de outra pessoa ou de outro computador, `403`. Ela não chama ferramenta, e um box
   sem o JWKS não deixa ninguém ver a tela. A credencial só vale na abertura: quem já está vendo continua depois de ela vencer e de o
   auth trocar a chave; quem corta a tela aberta é o auth (passo 2).
4. O box deixa passar do cliente o aperto de mão e os pedidos de imagem; mouse e teclado só da conexão que assumiu o controle
   (abaixo). A área de transferência é sempre descartada.

`GET /api/computer/screen` diz como a tela está (`ready`, `starting` ou `unavailable`, com o motivo): numa sessão, e só nesse
pedido, o auth assina a mesma credencial, e a API a usa para perguntar ao box. Antes dele, a página pede `POST /api/computer/wake`
ao auth, que acorda o computador (abaixo); a tela só é pedida quando ele está ligado. Nem bilhete, nem credencial, nem imagem vão
para log.

Um box com a imagem anterior a esta versão ainda espera a credencial antiga e recusa a tela: ele passa a aceitar a nova quando o
controlador o sobe com a imagem nova.

### Assumir e devolver o controle

No mesmo WebSocket, em quadros de texto (JSON); os binários são RFB. Os tipos estão em `@repo/contracts/computer-screen`.

| Quem manda | Mensagem | O que é |
| --- | --- | --- |
| a página | `{"type":"control.take"}` | assume; tira o controle de quem o tinha |
| a página | `{"type":"control.resume","token":"…"}` | reassume depois de uma reconexão |
| a página | `{"type":"control.release"}` | devolve ao agente |
| o box | `{"type":"control","state":"waiting"}` | o agente está terminando uma ação |
| o box | `{"type":"control","state":"controlling","token":"…"}` | o mouse e o teclado são desta conexão |
| o box | `{"type":"control","state":"viewing","reason":"released"\|"taken"\|"expired"}` | só olha |

Um quadro de texto que não é um destes fecha a conexão (`1008`). O box só escreve quadro de texto a quem já mandou um.

**Para o agente.** Na concessão, o box fecha os processos `@playwright/mcp` e `agent-desktop` das execuções. As `browser_*` e
`desktop_*` esperam (a chamada fica no diário como `waiting`); arquivos e `bash` seguem. Na devolução, o box apaga as leituras do
`agent-desktop` e toda execução precisa ler a tela de novo (`browser_snapshot`, `browser_take_screenshot`, `desktop_snapshot`,
`desktop_screenshot` ou `desktop_find`) antes de uma ação; antes disso a ação volta com o recado de leitura velha, sem acontecer. O
worker consulta `GET /v1/runs/self/screen`, não conta a espera no prazo (nem no do codemode) e grava `screen.wait`
(`waiting`/`resumed`).

**Senhas.** O que estiver num campo de senha quando a tela é devolvida (e depois, a cada ferramenta da tela) é trocado por `••••` em
toda resposta de ferramenta. Fica só na memória do box. Não cobre o que não é campo de senha.

**Cliente VNC.** O `x11vnc` roda com `-pointer_mode 1`, e só entrega o arraste enquanto o cliente tem um pedido de imagem pendente: quem
escrever um cliente (o do Android é `apps/mobile/.../domain/computer/Rfb.kt`) mantém um `FramebufferUpdateRequest` incremental no ar, como o noVNC. Os acentos vêm
pré-carregados pelo `xmodmap` que o openbox roda ao subir.

`AGENT_BOX_CONTROL_GRACE_MS` (60000): quanto o controle espera a conexão que caiu. Na nuvem, é a mesma variável no ambiente do
`box-controller`, que a repassa aos computadores (sem ela, o padrão).

**Em desenvolvimento.** O box do `pnpm dev` é local e não tem tela. Para ver uma, suba o box do compose (imagem, na porta do box local mais 1000) para o
dono da worktree e aponte o `pnpm dev` para ele:

Nenhum segredo é preciso: o box do compose confere o token e a tela pelas chaves públicas do auth do `pnpm dev`. O contêiner não
alcança o auth, que só atende o loopback: o script lê as chaves na subida, com o `pnpm dev` no ar, e o `auth-keys` de
`compose.dev.yaml` as entrega. Se o auth trocar de chave, suba de novo. Cada worktree
tem o seu (projeto `braid-agent-box-<slug>` do compose). `pnpm worktree:teardown` tira os contêineres e deixa o volume, com os
arquivos e os logins.

```sh
pnpm turbo run build --filter=@repo/runtime
pnpm secrets:exec -- node apps/agent-box/scripts/compose-dev.mjs        # up --build -d; os segredos não aparecem
# no .env.local da worktree, o endereço que ele imprime:  AGENT_LOCAL_BOX_URL=http://127.0.0.1:<porta>
pnpm dev                                                                 # reinicie: o endereço é lido na subida
pnpm secrets:exec -- node apps/agent-box/scripts/compose-dev.mjs down   # no fim
```

Entre com o usuário dono (o `admin@admin.com` da worktree) e abra Configurações > Computador. Com o box do compose no lugar do local,
o `coder` também passa a trabalhar nele, e a tela mostra o que ele faz.

## The journal

One file per `idempotency-key: <runId>:<toolCallId>` in `.box/journal`: `running` when the call starts, `done` with the result
(content and `isError`, as the MCP returns it) when it ends.

- Repeated and `done`: the stored result, nothing runs again.
- Repeated and in flight in this process: it waits for the first.
- `running` with nothing in flight (the box restarted, or writing the result failed): the command may have run, so it never runs
  again. The tool error is "A chamada começou, mas o box não guardou o resultado, que é desconhecido: confira o estado antes de
  repetir."
- The call does not depend on the HTTP request: if the client closes the connection, the command goes on and the result goes to the
  journal. Without a key the call runs with no journal (a repeat is another call), and it also goes on if the client leaves; only
  `POST /v1/runs/self/cancel` stops a command.

Folders older than `AGENT_BOX_JOURNAL_TTL_MS` (7 days) in `.box/journal`, `.box/spill` and `.box/home` are removed when the box starts.

## Ownership

One run per project. The `runId` of the token takes the workspace at its first call, renews it at each call and loses it after
`AGENT_BOX_IDLE_MS` (30 min) without a call, on `release` or on `cancel`. A run with a command in flight never loses it. Another run
in the same project gets the tool error "O workspace deste projeto está ocupado pela execução <runId>; tente de novo quando ela
acabar." `AGENT_BOX_MAX_RUNS` (4) caps the runs that own a workspace at once; above it, a tool error. The state is in
`.box/posses`, so it survives a restart. Every minute the box ends what belongs to a run whose ownership expired (its commands and its
browser).

## Running it

```sh
# pnpm dev starts it in LOCAL mode when there is an owner: port AGENT_BOX_PORT (3800-3899), the JWKS of the local auth, owner
# the user the auth returns for the access key this machine keeps (BRAID_OWNER_ACCESS_KEY; no key, or a refused one, and the box
# does not start), working directory AGENT_BOX_LOCAL_ROOT (default: ~). The box does not inherit the key.
# The image (git, ripgrep, fd, Chromium); the compose file publishes 127.0.0.1:3800:
AGENT_BOX_OWNER_USER_ID=<user id> AGENT_BOX_AUTH_JWKS_URL=<auth>/.well-known/jwks.json docker compose -f apps/agent-box/compose.yaml up --build
curl http://127.0.0.1:3800/health
```

In container mode the tools exist only inside a container (`/.dockerenv`, `/run/.containerenv`, the cgroup of process 1 or
`KUBERNETES_SERVICE_HOST`) or with `AGENT_BOX_ALLOW_HOST=1` (the tests). Otherwise the box starts with `/health` only and logs why.

Variables: `AGENT_BOX_OWNER_USER_ID`, `AGENT_BOX_AUTH_JWKS_URL`, `AGENT_BOX_MODE`, `AGENT_BOX_LOCAL_ROOT`, `AGENT_BOX_STATE_DIR`,
`AGENT_BOX_PORT`, `AGENT_BOX_HOST`, `WORKSPACE_ROOT`, `AGENT_BOX_ALLOW_HOST`, `AGENT_BOX_IDLE_MS`, `AGENT_BOX_MAX_RUNS`,
`AGENT_BOX_JOURNAL_TTL_MS`, `AGENT_BOX_CHROMIUM_PATH`, `AGENT_BOX_CONTROL_GRACE_MS`, `AGENT_BOX_EGRESS_PROXY` (cloud only; see
"The way out of a cloud box" and `.env.example`).

**The box can sign nothing and holds no secret**: it verifies with the public key. It does not load 1Password: in the cloud the owner
comes from the Kubernetes Secret the controller creates for that user, and the JWKS address from its Deployment. It has no model key, no MCP key, no 1Password token and
no database: those are the worker's.

### Production: one box per user

The release builds `braid-agent-box` and `braid-box-controller` and applies `ops/production/box-controller.yaml` (see "The release and
the computers"):

1. **The auth asks.** Migration `0003_box_do_usuario.sql` adds `user_box_requests` and a trigger: every `INSERT INTO users` (invite,
   admin bootstrap, `create-admin`, the copy from Postgres) writes an "ensure" request in the same transaction; a status change
   reopens it, and every time the auth starts it reopens all of them. Migration `0004_computador_do_usuario.sql` adds
   `user_computers`, the state of each computer (see "The life of a computer"). The auth (`features/user-box`) delivers what is
   pending every 5 s to the controller (`BOX_CONTROLLER_URL`), each request signed; a failure is retried after 30 s. Without the
   controller everything waits in the database.
2. **The controller does.** `apps/box-controller` (`POST /v1/boxes/<operation> {userId}`, signed by the auth) has five
   operations: `ensure`, `wake`, `pause`, `delete`, `address` (the contract of ADR 0064), each request signed by the auth (see
   "Credential"). It applies, by server-side apply in the
   namespace `braid-boxes`, the four objects of that user, all named `box-<hash of the user id>` (`userBoxId`): a Secret with the
   owner (no secret), a volume, a Deployment (one pod or none, `Recreate`, no service account token, no service links,
   non-root, read-only root filesystem) and a Service. `ensure` keeps the current `replicas` (a new computer is asleep); `wake` sets
   1 and answers when the pod is ready (up to 120 s); `pause` sets 0; `delete` removes the four and answers when the volume is gone.
   Its service account can only `get`, `create`, `patch` and `delete` those four kinds, only in `braid-boxes`.
3. **The worker asks for it.** The worker never computes an address: for a `coder` run it asks the auth, on the internal port
   (`POST /internal/computers/uses`, with the worker's service-account credential), for the computer of `run.userId`, and gets its
   state and, when it is running, the address the controller gave. A run never gets the address of another user's box. The API
   still computes the address from the id (`AGENT_BOX_NAMESPACE`) to open the screen, with the credential the auth signed for it.
4. **The network.** `braid-boxes` is default-deny. Only pods `app: api` and `app: worker` of the namespace `braid` reach a box, on
   3800. A box reaches **only the egress proxy** (ADR 0084, "The way out of a cloud box"): not DNS, not the internet directly, not
   another box, not the controller, not the API, the MCP, the auth or the Kubernetes API. The proxy takes only boxes, and goes out
   only to DNS and to public addresses on 443 (the private ranges and the addresses of the node are excluded, by the policy and by
   the proxy itself). The public key of the auth comes through its **public** address, through the proxy. Only the auth pod reaches
   the controller. The namespace enforces the `restricted` pod security profile.

#### The life of a computer

The state lives in the auth database (`user_computers`), one row per user:

| State | Meaning | Holds a slot |
| --- | --- | --- |
| `paused` | asleep: no pod, the disk stays. The state of a new computer | no |
| `waiting` | someone wants it and there is no slot (`reason: limit`), or the last try failed (`reason: start_failed`) | no |
| `waking` | `wake` asked, not answering yet | yes |
| `running` | on, answering | yes |
| `pausing` | `pause` asked, not confirmed yet | yes |

At most `AGENT_BOX_MAX_AWAKE` computers (default 3) hold a slot; who is over it waits in order of arrival. A `wake` that fails pauses
the computer, goes to the end of the line and tries again after 30 s. A suspended or disabled user leaves the line, the computer is
paused and does not wake; reactivating does not wake it. **Deleting the user in the auth database** writes the deletion request in
the same transaction: the computer and its volume are removed, retried until the controller confirms. There is no screen or command
to delete or suspend an account yet.

To see the states: `SELECT user_id, state, reason, attempts, last_error FROM user_computers;` on the auth database.

#### Waking and sleeping

A computer wakes on use and sleeps without it. A **use** is a row of `user_computer_leases` that lasts 2 minutes and is renewed every
30 s: a run of the `coder` (from the worker), the computer page open (`POST /api/computer/wake`) and the screen socket (the auth
renews it while the socket is open). When a worker or a page dies, its use expires and nothing else has to happen. A computer with no
live use for `AGENT_BOX_SLEEP_AFTER_MINUTES` (30, in the env of the auth) is paused.

- `waking`: the run waits in the worker, asking every second; the page shows "ligando" and the screen comes in by itself.
- `waiting` (no slot): the run goes back to the queue (no attempt spent, cancelable) and asks again after 5 s; the page and the
  conversation show how many are on and the maximum.
- `start_failed`, or not running after 150 s: the run goes on as `researcher` (`role.applied`, `box_unavailable`), and the
  conversation and the page say so and offer to try again. A new run or a "Tentar de novo" tries at once.

The run log carries `computer.state` (`waking`, `waiting` with `awake` and `max`, `ready`, `start_failed`).

**Start time.** The pod probes ask every second (startup) and every two (readiness), so that the wake does not wait for a probe.
Measured with the image on the development computer (`smoke-image.mjs`, which stops the container and starts another on the same
volume): screen ready about 1.1 s after `docker run`, first frame of the screen about 2 s after it. The cluster adds the scheduling
of the pod, the probes and the polls, which this does not measure; the target from the request to the screen is 20 s.

#### Limits, disk and backup

- Per computer: `AGENT_BOX_CPU_LIMIT` (`1`), `AGENT_BOX_MEMORY_LIMIT` (`2Gi`), `AGENT_BOX_STORAGE` (`5Gi`), in the env of the
  controller; `AGENT_BOX_MAX_AWAKE` (`3`), in the env of the auth. All in `ops/production/`. An invalid value stops the process
  at start, naming the variable.
- **The disk limit is not enforced.** The storage is the k3s default (`local-path`): it accepts the requested size and does not
  apply it, so one computer can fill the disk of the VPS. A new size in the configuration applies only to new volumes. The options are in
  "Disk: storage class options".
- **The files of the computers are not in the backup.** `ops/production/backup.sh` does not copy the volumes of `braid-boxes`: if
  the disk of the VPS is lost, they are lost.

#### The release and the computers

Nothing is applied by hand. In every release, `ops/production/deploy-release.sh`:

- builds `braid-agent-box` and `braid-box-controller` (also the image of the egress proxy) by the rule of the other images (`ops/production/service-changes.sh`: build when an
  input changed, reuse when not, build when in doubt) and imports both into k3s;
- after the app passed its own checks, renders `ops/production/box-controller.yaml` from the checkout with the tag of each image, adds
  the IPv4 addresses of the node to the `except` of the egress rule of the proxy (a node may have a public address, and it leads to
  the Kubernetes API and the kubelet), applies it, deletes the rule of earlier releases that let a box reach the internet
  (`boxes-egress-internet-only`; policies add up, and `apply` does not delete) and waits for the proxy. A proxy that does not come up
  leaves every computer without network: the release warns and goes on. If no IPv4 address of a node can be read, **the release fails** before the manifest is written
  (the computers stay as they were and the release is not recorded as the current one): the egress rule never goes out without them;
- waits for the controller. If it does not come up, the release **warns and goes on** (the computers stay as they were), shows the
  state of the pod without application logs and, when a variable is missing or invalid, **its name, never its value**;
- in the image cleanup, keeps the current release, the previous one and the image of **every computer**, the sleeping ones included
  (they have no pod, and with `imagePullPolicy: Never` a removed image would never come back). If the computers cannot be listed, no
  computer image is removed.

A new box image or a new limit reaches every existing computer by itself, also when the auth did not change: the controller comes up
with another revision of the box configuration in `GET /health`, and the auth, when it sees it (or when it starts), reopens every
request and the controller re-applies each box. The volumes stay, who sleeps stays asleep (and wakes on the new version) and who is on
restarts with the new image; a run in the middle of a command follows the rule of a box restart (the journal).

Going back to the previous release is **not** just `braid-deploy <sha>` or `rollout undo`: a release that brings migrations moves
`app.db`, `agents.db` and `auth.sqlite`, and the previous image refuses a database a newer build migrated. Going back means
restoring the three databases (what was written after the publication is lost) and only then bringing the Deployments back; the
procedure is "Voltar atrás" in [troca-segredos-por-servico.md](troca-segredos-por-servico.md#21-publicar), and the box images follow
[deploy runbook, step 21](deploy-k3s.md). A release from before the computers were part of it does not touch them: they stay on the
newest image. Its image cleanup only knows the release it replaces: going back **twice** to such releases removes the computer
images, and a sleeping computer then fails to wake with `ErrImageNeverPull` (rebuild as in "Known limits").

**Never `kubectl delete -f ops/production/box-controller.yaml`**: it deletes the namespace `braid-boxes` and, with it, everyone's files.

#### First publication

1. Nothing to put in the 1Password Environment for the boxes: the controller and the boxes hold no secret (ADR 0070). The auth only needs
   `AUTH_KEY_ENCRYPTION_KEY`, which it already has.
2. **Choose the storage class now** (see "Disk: storage class options"). The first publication already creates the volume of every
   existing user, and a volume never changes class. With the k3s default, the check of step 5 fails on the disk limit.
3. Have disk space on the VPS: the box image carries Chromium.
4. Publish as always. The auth and the API read 1Password only when they start: if this release reused one of them instead of building
   it, restart it (`kubectl -n braid rollout restart deployment/auth deployment/api`).
5. Check: `kubectl -n braid-boxes get deploy,svc,pvc` shows one computer per user, asleep (`0/0`), and then run the check below.
6. With the worker using the token of the auth (ADR 0069), check that a computer that is awake reaches the key:
   `kubectl -n braid-boxes exec deploy/box-<hash> -- node -e 'fetch(process.env.AGENT_BOX_AUTH_JWKS_URL).then((r) => console.log(r.status))'`
   must print `200`. It leaves through the egress proxy to the public address (`auth.<domain>`): a rule at the edge that blocks
   requests from the VPS itself would stop every computer. The check of the next section does this too.

#### Checking the computers

```bash
sudo bash /opt/braid/src/ops/production/check-computers.sh
```

Run it on the VPS after publishing. It is not part of the release. It creates two test computers (`braid-check-a` and `braid-check-b`,
the second one only as a target; the auth does not know them), with a 384 MiB volume, and deletes both at the end, whatever happens. It
needs memory on the node for two computers. It proves, and fails when it cannot prove:

- **`restricted`**: the namespace enforces it, a privileged pod is refused (server dry run, nothing is created), and inside the computer
  there is no root, no capability, no privilege escalation, seccomp is on and the root filesystem is read-only;
- **network**: the computer reaches the egress proxy, and reaches none of the internet directly, the cluster DNS, API, auth, MCP,
  web, controller, Kubernetes API, kubelet and another computer (by Service and by pod address; by address, since the computer does
  not resolve names). Each target is first reached from a pod allowed to, so a closed port is not just a service that is down;
- **proxy**: a listed name passes, `example.com` and two internal names are refused, and the computer reads the public keys of the
  auth through it;
- **disk limit**: writing beyond the volume fails inside it, and the other computer still writes; and no existing volume is of another
  class.

If a test computer cannot be deleted, the output gives the command to delete it.

#### Disk: storage class options

Today the computers use the k3s default, `local-path`, which **ignores the requested size** (its README: no support for the volume
capacity limit): one computer can fill the disk of the VPS, and the check fails. Choosing another class is the owner's decision; nothing
in this repository installs one. The options for a single node:

| Option | How it enforces | What it asks of the VPS |
| --- | --- | --- |
| OpenEBS Local PV Hostpath with `XFSQuota` or `EXT4Quota` | project quota on the directory of each volume (use 0% grace) | the filesystem of the `BasePath` with project quota on (XFS or ext4; a separate partition or a loop file avoids touching the root filesystem, which on ext4 must be unmounted to turn the feature on) |
| OpenEBS Local PV LVM | one logical volume per computer | an LVM volume group (a free disk or partition, or a loop file) |
| OpenEBS Local PV ZFS | `quota`/`refquota` of a dataset | a ZFS pool and the kernel module |
| Longhorn | one block device per volume | `open-iscsi` and noticeably more memory and CPU; heavy for a small VPS |

To use one: install it, put `- {name: AGENT_BOX_STORAGE_CLASS, value: <class>}` in the env of the controller in
`ops/production/box-controller.yaml`, publish and run the check. It applies to **new volumes only**; who already has one keeps the old
class. A volume still `Pending` (its computer never woke, so it has no files) can be deleted
(`kubectl -n braid-boxes delete pvc <name>`) and is recreated in the new class after
`kubectl -n braid rollout restart deployment/auth`. A `Bound` volume has the person's files: moving it means copying them.

## The worker side (`coder`)

The worker gets the box of the user of the run from one of two places: in local mode, `AGENT_LOCAL_BOX_URL`
(`capabilities/box-directory.ts`); otherwise the computer of the person,
which it asks the auth to wake and whose address the auth answers (`agents/computer`, only with `AUTH_INTERNAL_URL`). With `AUTH_INTERNAL_URL` it opens one lease per run at the auth (destination `computer`,
role `coder`) and each call reads the current token; when the auth refuses the person, the run stops and is not retried. Without it the worker cannot get a token, so the `coder` has no box. A run whose role is `coder` and that has a project opens the box at its start (`tools/list`,
the instructions of the `initialize`, `GET /v1/workspace/instructions`) and gets the `workspace` capability: the tools of the box,
each call with the token of the run (role `coder`, the `projectId` of the run) and `idempotency-key: <runId>:<toolCallId>` (inside a
codemode script, `<runId>:<toolCallId>:<n>`). The `AGENTS.md` of the repository goes at the end of the prompt, after the skills.

### The instructions of the repositories

The box looks at the root of the project workspace and, when that folder is not a repository itself, at the repositories cloned
under it (`repo` and `owner/repo`: a folder with a `.git` folder; hidden folders, `node_modules` and links do not count; one search
looks at 500 folders at most, the nearest first). Up to
three cloned repositories go in full, 32 KB in all; with more, and for what does not fit, the prompt has only the paths and the agent
reads the file it needs. In local mode only the root counts: the other folders are the other projects of the owner.

After every `bash` (also inside a codemode script) the worker asks again with the files the model already has, and what is new becomes
a system message before the next model call (`systemUpdate` of `runAgent`). It is stored in the transcript, so compaction keeps it and a
resumed run has it; a run that stopped between the clone and that message gets it on resume. It passes the content check like the first
one: on an attack the run stops. On resume, a file counts as delivered only when its whole text is in the stored prompt: its name alone
proves nothing, because the `AGENTS.md` of one repository can carry the heading of another. A file already delivered is not sent again when it changes. Without the `read` feature nothing goes in.

| Situation | What happens |
| --- | --- |
| no `AUTH_INTERNAL_URL`, no namespace nor local box, or a run without a project | the `coder` runs as `researcher`, `role.applied` with `reason: "no_workspace"` |
| the auth refuses the person (suspended, disabled, deleted), at the start or at a renewal | the run ends as failed with "a conta desta pessoa não está mais ativa" and is not retried; the computer is paused by the auth |
| the box does not answer when the run opens, or refuses the token (another user's local box: `403`) | same, `reason: "box_unavailable"` |
| the box goes down during a call | the call retries with a short wait for up to 30 s, then it is a tool error ("O box não respondeu; a chamada pode ter rodado ou não"); the run goes on |
| a request outlives its deadline with the box alive (the client's `RequestTimeout`, or the `headersTimeout`/`bodyTimeout` of the Node `fetch`, about 300 s) | the worker asks `GET /health`; if the box answers, it re-attaches with the same key (the box waits for the call in flight through the journal) and this does not count in the 30 s of downtime. Only the tool's own deadline (the `timeout` of the `bash` plus 60 s) gives up, with the tool error "O comando passou do prazo" |
| the box answers an error that is not a drop (4xx, a protocol error, a tool error) | no retry: it goes to the model as a tool error. Only network errors (refused or dropped connection, `fetch failed`, `ECONN*`, `UND_ERR_SOCKET`) and HTTP 5xx count as a drop |
| the worker restarts during a long `bash` | the resumed run repeats the call with the same key: the box returns the result of the first, the command ran once |
| the owner cancels the run | the worker calls `POST /v1/runs/self/cancel`: the command dies and the workspace is released |
| the run ends (success, failure, `ask_user`) | the worker calls `POST /v1/runs/self/release` |
| the worker shuts down, or loses the lease | the worker calls nothing: the command keeps running and the resume finds the ownership and the journal |

Only the `coder` opens the box: the `organizador` and the `researcher` never call it. The destructive-command gate is the box's,
also for the `bash` of a codemode script; the `$keep` of a script writes through the `write` of the box, in `.codemode/<toolCallId>/`
of the project workspace. In `pnpm dev` of a worktree `AGENT_LOCAL_BOX_URL` comes from the `AGENT_BOX_PORT` of its `.env.local`.

## Known limits

- **The disk limit is not enforced** with the k3s storage (see "Disk: storage class options") and the box files are **not backed up**.
- **Only what is in `/workspace` survives a restart of the computer** (pause, wake or new image). The `HOME` is there
  (`/workspace/.home`, ADR 0065), so files, logins and the browser profile stay; `/tmp` does not.
- **The kubelet may remove an unused image under disk pressure** (its own image collection, not the release cleanup). With every
  computer asleep the box image has no container; if a wake fails with `ErrImageNeverPull`, `echo agent-box | sudo tee
  /opt/braid/force-rebuild` and publish again.
- **The content check does not read the output of `bash`.** Of the box, the `browser_*`, `desktop_*`, `read` and `grep` tools are checked
  (`docs/runbook/worker.md`, "The content check"); what a `curl` in `bash` prints reaches the model unchecked.
- **The local box is reachable only where the worker can reach it.** `pnpm dev` works because worker and box share the machine. A
  production worker reaching a box on the owner's computer needs a connection opened from the computer (a pairing and a reverse
  tunnel), not built yet.
- **Local mode has no screen at all.** The web has no on-screen keyboard: on a phone browser one can click, drag and scroll, not
  type (the Android app can, ticket #443). The clipboard of the device is not sent.
- **`bash` is not confined to the project folder.** Only the file tools (`read`, `write`, `edit`, `grep`, `find`, `ls`) are; a
  command can reach another project, `.box`, another run's home and, in local mode and the compose box, internal addresses (a
  cloud box reaches only the egress proxy, ADR 0084). The boundary is the container, plus the destructive-command gate. A separate
  user for the terminal was left out (spec #534).
- **A cloud box reaches only the list** (ADR 0084). `ssh` to a repository, plain `http`, other ports and tools that ignore the proxy
  variables do not get out; a native module that downloads headers from `nodejs.org` fails to build until that name is on the list.
  The listed destinations can themselves receive data, and one proxy serves every box.
- **Expired ownership after a box restart.** The minute sweep only knows the runs this box process served: after a restart of the
  local box, what a run left running is killed at its `release` or `cancel`, not by expiry. In the container a restart ends every
  process.
- **A cancel that arrives after the job's lease expired does not reach the box.** If the owner cancels a run whose job lease already
  expired, `jobs.recover` closes the job as cancelled and the worker never calls `POST /v1/runs/self/cancel`: the command keeps
  running until its own `timeout`, and the ownership expires on its own (`AGENT_BOX_IDLE_MS`, never with a command in flight).
- **The journal, the spill and the run homes are swept at start.** Folders older than `AGENT_BOX_JOURNAL_TTL_MS` (7 days) in
  `.box/journal`, `.box/spill` and `.box/home` go when the box starts, not while it runs: a box that stays up for weeks keeps them
  until the next restart.

## Tests

The screen credential: `packages/runtime/src/screen-token.test.ts`, `apps/agent-box/src/server.viewer.test.ts`,
`apps/auth/src/features/computer-screen/computer-screen.test.ts`, `apps/api/src/http/computer-screen/computer-screen.integration.test.ts`
and `test/arquitetura/tela-sem-segredo.test.ts`.

The credential: `apps/agent-box/src/credential.test.ts` and `test/general-agent/computer-credential.test.ts` (the real auth, the
controller, the box and the worker: renewal, two people and two boxes, key rotation, suspension), and
`apps/box-controller/src/server.signed.test.ts`. Isolation between users: `apps/agent-box/src/server.test.ts` ("o box e de um usuario so") starts two real boxes with two owners and
two secrets and shows that a token of one never opens the other; `packages/runtime/src/user-box.test.ts` and
`apps/worker/src/agents/general-agent/capabilities/box-directory.test.ts` cover the names, the addresses and the secrets;
`apps/box-controller/src/*.test.ts` covers the objects of each user (nothing shared), the contract (the same suite against the
fake and against Kubernetes with a fake transport) and the controller's HTTP door;
`apps/auth/src/db/migrations.integration.test.ts` and `features/user-box/*.test.ts` cover what is written with the user and the
life of the computers (the maximum, failures, suspension, deletion, restart); `test/arquitetura/agente-sem-maos-no-worker.test.ts` keeps `child_process` and writes to disk out of the general agent in
the worker.

`test/general-agent/coder-box.test.ts` starts the box as a real process and runs the `coder` against it through the worker: reading,
writing and `bash`, a run of another user (refused, runs as `researcher`, nothing touched), the box dying in the middle of a `bash`, the worker shutting down in the middle of a long `bash` (the command runs
once), the owner's cancellation, the codemode. `apps/agent-box/src/server.test.ts` starts a real box over a temporary folder and talks to it over HTTP: the token, each tool, the
confinement, the journal (once, wait, restart, client gone), cancellation, ownership and the cap.
`apps/agent-box/src/server.browser.test.ts` does the same with a real Chromium (`AGENT_BOX_TEST_CHROMIUM`, `/usr/bin/chromium` or the
one `pnpm exec playwright install chromium` left in `~/.cache/ms-playwright`): a local page, the screenshot read back as an image, no
shared cookies between runs, and the browser (Chromium included) dying at release, cancel, expired ownership and shutdown.
`apps/agent-box/src/server.screen.test.ts` covers the box with a screen (one browser, screen ownership, restart, login kept) with a real
Chromium and a fake X server; `apps/agent-box/src/server.desktop.test.ts` covers the `desktop_*` tools (the list of the pinned
`agent-desktop`, and a fake one for ownership, journal, cancel, environment and the screenshot);
`src/screen/supervisor.test.ts` covers the restarts. The guard and the sandbox of the browser are checked with a real Chromium in
`server.browser.test.ts` and `server.screen.test.ts`, the proxy and the address check in `packages/runtime/src/filter-proxy.test.ts`
and `ssrf-guard.test.ts`, and the end of a run's processes, its home and the local process limit in `server.test.ts`.

The image is proven by `node apps/agent-box/scripts/smoke-image.mjs [image]` (it needs Docker, the image built with
`docker build -f apps/agent-box/Dockerfile -t braid-agent-box:dev .` and `@repo/runtime` built). It runs the container with the
restrictions and writable volumes of the pod (read-only root, no capabilities, no new privileges, empty `/tmp`, the volume on
`/workspace`, a temporary host folder) and checks the whole screen, the one browser, the ownership, the restarts, the environment of
the screen processes, the listening ports, what survives a replaced container, the refused internal addresses, the end of a run's
processes, the home per run and why the Chromium sandbox is off. The test page runs in a second container on a Docker network with a
non-reserved subnet, which the script creates and removes.
