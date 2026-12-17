# The agent box (`apps/agent-box`)

Design: [ADR 0050](../adr/0050-laco-do-agente-no-worker-box-so-ferramentas.md), spec #412. This page is what you need to run the
box, to call it and to read what it keeps on disk.

The box is the container where the `coder` role works. It is an **MCP server over streamable HTTP** (`POST /mcp`, no MCP session)
that only runs the tools that need isolation: `read` (text and images), `write`, `edit`, `bash`, `grep`, `find`, `ls`. The loop of
the agent (model calls, roles, skills, external MCPs, codemode, compaction) runs in the worker, which calls the box once per tool
call.

The box also carries **the browser of the `coder`**: the `browser_*` tools (see "The browser" below). The worker never runs a browser.

## Credential

`Authorization: Bearer <per-run token>`: the token the worker signs with `AGENT_RUN_TOKEN_SECRET` (claims `userId`, `runId`,
`projectId`, `role`, `exp`; `@repo/runtime/run-token`, the same module the MCP of the app uses). No valid token is `401`; a token of
a role other than `coder` is `403`. Only `GET /health` is open. The project, the run and the role of a call come from the token,
never from a tool argument; a token without a project (or with an id that is not a folder name) is a tool error.

## Routes

| Route | What |
| --- | --- |
| `GET /health` | `{ "ok": true }`, no credential |
| `POST /mcp` | the MCP: `tools/list`, `tools/call`. One `tools/call` per request when `idempotency-key` is sent |
| `POST /v1/runs/self/cancel` | kills the commands in flight of the run in the token and releases its workspace |
| `POST /v1/runs/self/release` | only releases the workspace (the run ended) |
| `GET /v1/workspace/instructions` | `{ text, files, truncated }` for the `AGENTS.md` (or `CLAUDE.md`) of the repository in the project workspace, or `204` |

`initialize.instructions` carries the text the model should read about the tools (`WORKSPACE_INSTRUCTION`).

## The workspace

`WORKSPACE_ROOT/<projectId>`, created at the first call. The file tools never leave it (no `..`, no symlink out, no absolute path
elsewhere). The state of the box is in `WORKSPACE_ROOT/.box/` (journal, ownership, long outputs), outside every project, so the file
tools do not reach it. **`bash` is not confined**: a command can `cd ..` into another project or into `.box`; the container is the
boundary, and the destructive-command gate (`rm -rf` outside `/tmp`, `sudo`, `git push --force`...) still applies.

## The browser

The `tools/list` of the box also has the `browser_*` tools (`browser_navigate`, `browser_snapshot`, `browser_take_screenshot`,
`browser_click`, `browser_type`, `browser_evaluate`, `browser_tabs`...), from `@playwright/mcp`, **pinned to an exact version in
`apps/agent-box/package.json`** (nothing is fetched with `npx` at run time). The box wraps it; it does not expose the Playwright MCP
over HTTP. 0.0.87 can serve streamable HTTP (`--port`, one browser context per HTTP client, default `localhost` bind), but that port
would have no token, no project, no journal, no ownership and no cap: wrapping gets all of them from the box.

- One `@playwright/mcp` process (stdio, `--headless --isolated --no-sandbox`, `--executable-path` = `AGENT_BOX_CHROMIUM_PATH`) **per
  run that owns the workspace**, started at the first call of a `browser_*` tool. `--isolated` keeps the profile in memory: tabs,
  cookies and storage belong to that run, and the next run of the same project starts clean.
- It works in the project folder (its `cwd` is the workspace root; it reads and writes nowhere else) and writes what it saves in
  `WORKSPACE_ROOT/<projectId>/.browser/`: screenshots (`page-<timestamp>.png`) and page snapshots (`.yml`). The result text names the
  file with a path relative to the project, and `--image-responses omit` keeps the image out of the result: the model looks at a
  screenshot with `read` (it returns the image), not twice.
- Only `http(s)` pages. `file://` and paths outside the project are blocked by the Playwright MCP. `browser_run_code_unsafe` (it runs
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

## The journal

One file per `idempotency-key: <runId>:<toolCallId>` in `.box/journal`: `running` when the call starts, `done` with the result
(content and `isError`, as the MCP returns it) when it ends.

- Repeated and `done`: the stored result, nothing runs again.
- Repeated and in flight in this process: it waits for the first.
- `running` from a process that no longer exists (the box restarted, each process has its own boot id): the tool error "A chamada
  foi interrompida por um reinício do box; o resultado é desconhecido: confira o estado antes de repetir."
- The call does not depend on the HTTP request: if the client closes the connection, the command goes on and the result goes to the
  journal. Without a key the call runs with no journal (a repeat is another call), and it also goes on if the client leaves; only
  `POST /v1/runs/self/cancel` stops a command.

Folders older than `AGENT_BOX_JOURNAL_TTL_MS` (7 days) in `.box/journal` and `.box/spill` are removed when the box starts.

## Ownership

One run per project. The `runId` of the token takes the workspace at its first call, renews it at each call and loses it after
`AGENT_BOX_IDLE_MS` (30 min) without a call, on `release` or on `cancel`. A run with a command in flight never loses it. Another run
in the same project gets the tool error "O workspace deste projeto está ocupado pela execução <runId>; tente de novo quando ela
acabar." `AGENT_BOX_MAX_RUNS` (4) caps the runs that own a workspace at once; above it, a tool error. The state is in
`.box/posses`, so it survives a restart.

## Running it

```sh
# pnpm dev starts it when AGENT_RUN_TOKEN_SECRET is there: AGENT_BOX_PORT (3800-3899), workspace in .data/agent-box-workspace
# The image (git, ripgrep, fd, Chromium); the compose file publishes 127.0.0.1:3800:
AGENT_RUN_TOKEN_SECRET=$(openssl rand -hex 24) docker compose -f apps/agent-box/compose.yaml up --build
curl http://127.0.0.1:3800/health
```

The tools exist only inside a container (`/.dockerenv`, `/run/.containerenv`, the cgroup of process 1 or
`KUBERNETES_SERVICE_HOST`) or with `AGENT_BOX_ALLOW_HOST=1` (`pnpm dev` and the tests). Otherwise the box starts with `/health`
only and logs why. Production is `ops/production/agent-box.yaml` (applied by hand, like `ai-memory.yaml`).

Variables: `AGENT_BOX_PORT`, `AGENT_BOX_HOST`, `AGENT_RUN_TOKEN_SECRET`, `WORKSPACE_ROOT`, `AGENT_BOX_ALLOW_HOST`,
`AGENT_BOX_IDLE_MS`, `AGENT_BOX_MAX_RUNS`, `AGENT_BOX_JOURNAL_TTL_MS`, `AGENT_BOX_CHROMIUM_PATH` (see `.env.example`).

**The box has one secret: `AGENT_RUN_TOKEN_SECRET`** (the `agent-box-runtime` scope of 1Password, the same value as the worker's and
the MCP's). It has no model key, no MCP key and no database: those are the worker's. Each worktree has its own port
(`AGENT_BOX_PORT`, 3800-3899, written by `pnpm worktree:new`), and `pnpm dev` starts the box when the secret is there.

### Production

`ops/production/agent-box.yaml` (applied by hand after review; the release does not build or apply it): a Deployment of one replica
(`Recreate`, the volume is RWO), a 5 Gi workspace volume, the Service `agent-box` on 3800 and the NetworkPolicy
`agent-box-from-api-only`, which lets in only pods labelled `app: api`, port 3800. The worker lives in the API pod, so that is the one
door; the box calls nobody, so it needs no egress rule. The API pod gets `AGENT_BOX_URL=http://agent-box.braid.svc.cluster.local:3800`
and `BRAID_MCP_URL` from `ops/production/apps.template.yaml`; `AGENT_RUN_TOKEN_SECRET` comes from 1Password in the three scopes
(`api-runtime`, `mcp-runtime`, `agent-box-runtime`). Until the box is applied, `AGENT_BOX_URL` points at nothing and the `coder`
runs as `researcher` (`box_unavailable`). Order: set the secret in the three scopes, build and import `braid-agent-box:<sha>`, replace
`REPLACE_SHA`, `kubectl apply -f ops/production/agent-box.yaml`, then check `GET /health` from the API pod.
`ops/production/agent-wiring.test.mjs` (in `pnpm ops:test`) checks the address, the port and the policy.

## The worker side (`coder`)

The worker reaches the box with `AGENT_BOX_URL` (the address only, no path: `http://127.0.0.1:3800`) and signs the token with
`AGENT_RUN_TOKEN_SECRET`. With both, a run whose role is `coder` and that has a project opens the box at its start (`tools/list`,
the instructions of the `initialize`, `GET /v1/workspace/instructions`) and gets the `workspace` capability: the tools of the box,
each call with the token of the run (role `coder`, the `projectId` of the run) and `idempotency-key: <runId>:<toolCallId>` (inside a
codemode script, `<runId>:<toolCallId>:<n>`). The `AGENTS.md` of the repository goes at the end of the prompt, after the skills.

| Situation | What happens |
| --- | --- |
| no `AGENT_BOX_URL`, no secret, or a run without a project | the `coder` runs as `researcher`, `role.applied` with `reason: "no_workspace"` |
| the box does not answer when the run opens | same, `reason: "box_unavailable"` |
| the box goes down during a call | the call retries with a short wait for up to 30 s, then it is a tool error ("O box não respondeu; a chamada pode ter rodado ou não"); the run goes on |
| a request outlives its deadline with the box alive (the client's `RequestTimeout`, or the `headersTimeout`/`bodyTimeout` of the Node `fetch`, about 300 s) | the worker asks `GET /health`; if the box answers, it re-attaches with the same key (the box waits for the call in flight through the journal) and this does not count in the 30 s of downtime. Only the tool's own deadline (the `timeout` of the `bash` plus 60 s) gives up, with the tool error "O comando passou do prazo" |
| the box answers an error that is not a drop (4xx, a protocol error, a tool error) | no retry: it goes to the model as a tool error. Only network errors (refused or dropped connection, `fetch failed`, `ECONN*`, `UND_ERR_SOCKET`) and HTTP 5xx count as a drop |
| the worker restarts during a long `bash` | the resumed run repeats the call with the same key: the box returns the result of the first, the command ran once |
| the owner cancels the run | the worker calls `POST /v1/runs/self/cancel`: the command dies and the workspace is released |
| the run ends (success, failure, `ask_user`) | the worker calls `POST /v1/runs/self/release` |
| the worker shuts down, or loses the lease | the worker calls nothing: the command keeps running and the resume finds the ownership and the journal |

Only the `coder` opens the box: the `organizador` and the `researcher` never call it. The destructive-command gate is the box's,
also for the `bash` of a codemode script; the `$keep` of a script writes through the `write` of the box, in `.codemode/<toolCallId>/`
of the project workspace. In `pnpm dev` of a worktree `AGENT_BOX_URL` comes from the `AGENT_BOX_PORT` of its `.env.local`.

## Known limits

- **`bash` is not confined to the project folder.** Only the file tools (`read`, `write`, `edit`, `grep`, `find`, `ls`) are; a
  command can reach another project or `.box`. The boundary is the container, plus the destructive-command gate.
- **A cancel that arrives after the job's lease expired does not reach the box.** If the owner cancels a run whose job lease already
  expired, `jobs.recover` closes the job as cancelled and the worker never calls `POST /v1/runs/self/cancel`: the command keeps
  running until its own `timeout`, and the ownership expires on its own (`AGENT_BOX_IDLE_MS`, never with a command in flight).
- **The journal and the spill are swept at start.** Folders older than `AGENT_BOX_JOURNAL_TTL_MS` (7 days) in `.box/journal` and
  `.box/spill` go when the box starts, not while it runs: a box that stays up for weeks keeps them until the next restart.

## Tests

`test/general-agent/coder-box.test.ts` starts the box as a real process and runs the `coder` against it through the worker: reading,
writing and `bash`, the box dying in the middle of a `bash`, the worker shutting down in the middle of a long `bash` (the command runs
once), the owner's cancellation, the codemode. `apps/agent-box/src/server.test.ts` starts a real box over a temporary folder and talks to it over HTTP: the token, each tool, the
confinement, the journal (once, wait, restart, client gone), cancellation, ownership and the cap.
`apps/agent-box/src/server.browser.test.ts` does the same with a real Chromium (`AGENT_BOX_TEST_CHROMIUM`, `/usr/bin/chromium` or the
one `pnpm exec playwright install chromium` left in `~/.cache/ms-playwright`): a local page, the screenshot read back as an image, no
shared cookies between runs, and the browser (Chromium included) dying at release, cancel, expired ownership and shutdown. The same
checks run inside the image with `node apps/agent-box/scripts/smoke-image.mjs [image]` (it needs Docker, the image built with
`docker build -f apps/agent-box/Dockerfile -t braid-agent-box:dev .` and `@repo/runtime` built): it starts the container, opens the
`/health` of the box with `browser_navigate`, takes the screenshot, reads it with `read`, checks the cookies between two runs and that
`release` leaves no Chromium running.
