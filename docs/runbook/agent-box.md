# The agent box (`apps/agent-box`)

Design: [ADR 0050](../adr/0050-laco-do-agente-no-worker-box-so-ferramentas.md), spec #412. This page is what you need to run the
box, to call it and to read what it keeps on disk.

The box is the container where the `coder` role works. It is an **MCP server over streamable HTTP** (`POST /mcp`, no MCP session)
that only runs the tools that need isolation: `read` (text and images), `write`, `edit`, `bash`, `grep`, `find`, `ls`. The loop of
the agent (model calls, roles, skills, external MCPs, codemode, compaction) runs in the worker, which calls the box once per tool
call.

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
elsewhere). The state of the box is in `WORKSPACE_ROOT/.box/` (journal, leases, long outputs), outside every project, so the file
tools do not reach it. **`bash` is not confined**: a command can `cd ..` into another project or into `.box`; the container is the
boundary, and the destructive-command gate (`rm -rf` outside `/tmp`, `sudo`, `git push --force`...) still applies.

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
`.box/leases`, so it survives a restart.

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
`AGENT_BOX_IDLE_MS`, `AGENT_BOX_MAX_RUNS`, `AGENT_BOX_JOURNAL_TTL_MS` (see `.env.example`).

## Tests

`apps/agent-box/src/server.test.ts` starts a real box over a temporary folder and talks to it over HTTP: the token, each tool, the
confinement, the journal (once, wait, restart, client gone), cancellation, ownership and the cap.
