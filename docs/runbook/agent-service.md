# The agent service (`apps/agent-service`)

> **Superseded in part (spec #412, option B).** `apps/agent-service` became `apps/agent-box`, and it is no longer a service that
> runs the loop: it is an MCP server of tools. For the box see [agent-box.md](./agent-box.md). The worker side of this page
> (`AGENT_SERVICE_URL`, `RemoteAgentRunner`, the WebSocket protocol) is the old design and goes away with the ticket that gives the
> worker a client for the box.

Design: [`docs/tdd/servico-do-agente.md`](../tdd/servico-do-agente.md), [ADR 0050](../adr/0050-laco-do-agente-no-worker-box-so-ferramentas.md).
This page is what you need to run it and to read its logs.

The agent service runs the loop of the general agent (model calls and tools) for the worker, **without keeping state**. The
worker keeps the transcript in `agents.db`, the job lease, cancellation and resumption.

## The switch

| Worker environment | The `agent` destination of a chat turn |
| --- | --- |
| no `AGENT_SERVICE_URL` (default) | runs in the worker, exactly as before |
| `AGENT_SERVICE_URL` + `AGENT_SERVICE_TOKEN` | runs in the service, **except** conversations with Gmail on (`meta.gmailEnabled`, or a `/email` turn), which always stay in the worker |

`AGENT_SERVICE_URL` is `http://host:port` (or `https`, `ws`, `wss`). With the URL but no token the worker refuses to start.

**The app tools (ADR 0053).** The service has the capabilities with no domain (`web-access`, `sub-agent`, `ask-user`) and, when the
worker has `AGENT_RUN_TOKEN_SECRET` and the service has `BRAID_MCP_URL`, the `app` capability: the tools of `apps/mcp` (tasks, artifacts,
projects, series, `apply_changes`, sleep and workouts), without prefix. The worker signs one token per run
(`{userId, runId, projectId, role, exp}`, HMAC-SHA256 with `AGENT_RUN_TOKEN_SECRET`, valid for 6 hours by default (`AGENT_RUN_TOKEN_TTL_MS`), a new one on each `start`) and sends it in
`start.mcpToken`; `apps/mcp` (which has the same secret) acts as that user and nobody else. Every tool call carries
`idempotency-key: <runId>:<toolCallId>`, which the MCP forwards to the API: a call repeated by a resumption (the same `toolCallId`)
returns the first result and creates nothing. Without the secret in the worker the service has only the capabilities with no
domain: **do not set `AGENT_SERVICE_URL` where the agent needs the task and artifact tools unless the secret and `BRAID_MCP_URL`
are set too.**
The rule is one-way and strict: **`AGENT_RUN_TOKEN_SECRET` in the worker requires `BRAID_MCP_URL` in the service** (and the same secret in `apps/mcp`).
The worker then asks for `app` on every remote `start`; a service without the URL does not know the capability and ends each run with a
non-retryable error (`The agent service has no capability "app"`), and an MCP with another secret answers 401 to every tool call.
A token lasts 6 hours by default (`AGENT_RUN_TOKEN_TTL_MS` in the worker changes it; the worker has no duration limit for a job, so this is the cap on one attempt): a single attempt longer than that gets 401 on its later tool calls until the next `start`. If the service has the MCP configured but cannot reach it, the run ends with a retryable error (it never runs
without the tools it was promised). The other destinations (`query`, `write`, `config`), the model mode, `claude_code` and
scheduled runs never go to the service.

## Running it

- `pnpm dev` starts it next to the worker (`apps/agent-service/scripts/dev.mjs`). Its port is `AGENT_SERVICE_PORT`, in the range
  3800-3899 (`pnpm worktree:new` writes one into the `.env.local` of each worktree; the main checkout uses 3800).
  Without `AGENT_SERVICE_TOKEN` it does not start, and `pnpm dev` goes on without it.
- To try it in a worktree, put `AGENT_SERVICE_URL=http://127.0.0.1:<AGENT_SERVICE_PORT>` in the `.env.local` and the same
  `AGENT_SERVICE_TOKEN` (32 characters or more) in the environment of both. For the app tools add `AGENT_RUN_TOKEN_SECRET`
  (32 or more, the same in the worker and in `apps/mcp`) and `BRAID_MCP_URL=http://127.0.0.1:<MCP_PORT>/mcp` for the service. The service calls the model with its own provider
  keys (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`: scope `agent-service-runtime`, see
  [onepassword.md](./onepassword.md)); the worker only sends the model choice.
- `GET /health` answers `{"ok":true}` with no credential. The runs are on the WebSocket `GET /v1/runs`, with
  `Authorization: Bearer <AGENT_SERVICE_TOKEN>` (401 otherwise).
- `AGENT_SERVICE_HOST` defaults to `127.0.0.1`; in a container set `0.0.0.0` and expose only this port to the worker.
- `scripts/supervisor` does not change (ADR 0038): in production the service runs in its own container, not in the API one.

## The protocol

`@repo/agents/service-protocol` (zod, no pi). One WebSocket per run.

| worker to service | |
| --- | --- |
| `start` | run, user, model choice, transcript to resume (always the whole transcript), `compaction` seed `{seq, summary, firstKeptSeq}` of the last summary, prompt, and the **role** (see [Roles](#roles)); a start with no role (older callers) still carries the base instructions and the capabilities to activate |
| `persisted {seq, target?}` | the worker wrote message `seq` (its position in the transcript) to `agents.db`; `target: "compaction"` acks the `compaction` with that `seq` instead (the two acks never alias) |
| `cancel {reason}` | the owner cancelled (`cancelled`), the worker lost the job lease (`lease_lost`) or is shutting down |
| `answer` | reserved |

| service to worker | |
| --- | --- |
| `message {seq, message}` | a new transcript message (assistant or tool result) |
| `update {update}` | `text`, `tool.started`, `tool.finished`, `message.discarded`, `run.resumed` (written to the log as `runAgent` does); `capability.unavailable`, `mcp.connected` (the MCP client, see below) and `role.applied` (a requested role that could not run) are written to the log too |
| `usage` | the cost of each model call |
| `awaiting_user {question, toolCallId}` | the agent called `ask_user`; the worker stores the question and writes it as the last agent line |
| `compaction {seq, summary, firstKeptSeq, tokensBefore, tokensAfter, trigger}` | the context was summarised (`auto` or `overflow`); `seq` is the transcript length at that moment. The worker writes a `compaction` row and answers `persisted {target: "compaction"}`; the service waits for it like for a message. The transcript never shrinks: the summary is a view over it. The summary call arrives as `usage {purpose: "compaction"}`, and the first call after it carries `afterCompaction: true` |
| `end {reason}` | `done`, `turn_limit`, `cancelled`, `error` (with `message` and `retryable`) |

**The rule that keeps resumption:** the service waits for `persisted` of an assistant message before it runs the first tool
of that message. Without it in 30 s it ends with `end {reason: "error"}` and the tool never runs.

- Lease lost, or the signal aborted: the worker sends `cancel`, closes the socket and raises the reason
  (`LeaseLostError`, cancellation); the service aborts the loop and the tool in flight.
- The socket closes with no `end` (the service crashed, the network dropped): the worker raises a retryable
  `RunFailedError`. The run goes back to the queue and the next attempt opens another `start` with the stored transcript; the
  unanswered tool calls run again with the same `toolCallId`, and the answered ones do not.

## Roles

The JEV picks the role of the general agent (ADR 0051) and the worker sends only its name in `start.role`; what each role uses is
the service's (`apps/agent-service/src/roles/catalog.ts`). A start **with** a role ignores the `capabilities`, `instructions` and
`maxTurns` of the start.

| | `organizador` | `researcher` | `coder` |
| --- | --- | --- | --- |
| capabilities (prompt order) | `app`, `ask-user` | + `web-access`, `sub-agent`, `mcp` | the same as `researcher`, then `workspace` (only in the box, see below); `codemode` (phase 10) joins them |
| MCP servers | none | `exa`, `context7`, `firecrawl` | + `github`, `ai-memory` (read tools only); the browser is not an MCP server of the worker: it is the `browser_*` tools of the box (`docs/runbook/agent-box.md`) |
| `maxTurns` | 40 | 40 | 150 |
| compaction | 80% of the window, keep 20k | the same | the same, keep 40k |

- **Instructions**: `apps/agent-service/roles/<role>/AGENTS.md`, read once at startup (a missing file stops the service). They
  open the system prompt; the instructions of the active capabilities follow, in the order above (fixed, for the prompt cache).
  The skill list (phase 6, below) and the repository `AGENTS.md` (phase 9, `repository-instructions`) come after them, as capabilities that are listed last.
  The image (`apps/agent-service/Dockerfile`) copies `roles/`, `config/` and `skills/` next to `dist/`.
- **No workspace, no coder**: a role that `requires` the `workspace` runs as `researcher` unless the service has the box
  (`SessionOptions.roleEnvironment.workspace`, set in phase 9 from `AGENT_SERVICE_SANDBOX=container`). The service sends
  `update {role.applied, requested: "coder", applied: "researcher", reason: "no_workspace"}` and adds a line to the prompt saying
  there is no file access.
- **The app capability is optional per run**: with no `BRAID_MCP_URL` in the service, or no `mcpToken` in the start, the role runs
  without the app tools and the service sends `capability.unavailable {name: "app", reason: "not_configured" | "no_token"}`.
- `start.askUser: false` (the worker sends it when the run has no conversation) removes `ask-user` from the role: nobody could answer it.
- The role also goes in the per-run MCP token (`role` claim), and the worker records the JEV's choice as `role` and `roleSource` of
  `routing.decision`; a retry reads it from the log instead of asking the JEV again. With no decision in the log the role is
  `researcher`.
- The JEV asks `web` and `code` in the same call as `query`, `write` and `config` (`ROLE_QUESTIONS_SEPARATE_CALL = false` in
  `packages/routing/src/config.ts`). If the measurement of ADR 0051 says so, set it to `true`: the two questions go in a second call,
  made only when the destination is `agent`.

## The box (coder): the `workspace` capability

The `coder` role has files and a shell, **only when the service runs in the box** (`AGENT_SERVICE_SANDBOX=container`, the image of
`apps/agent-service/Dockerfile`). Anywhere else (`pnpm dev`, the default `none`) the role runs as `researcher`, the service sends
`role.applied {reason: "no_workspace"}` and the tools below do not exist; a start with no role that asks for `workspace` is refused
(`The agent service has no capability "workspace"`). Any value of `AGENT_SERVICE_SANDBOX` other than `container` or `none` stops the service. `container` only takes effect when a container really exists: `/.dockerenv` or `/run/.containerenv`, a `kubepods`/`containerd`/`docker` entry in `/proc/1/cgroup`, or `KUBERNETES_SERVICE_HOST` set (Kubernetes always injects it). On a host the service logs a warning (`AGENT_SERVICE_SANDBOX=container ignored`) and behaves as `none`.

| Variable | |
| --- | --- |
| `AGENT_SERVICE_SANDBOX` | `container` turns the capability on; `none` (default) leaves it off |
| `WORKSPACE_ROOT` | the root of the workspace (`/workspace` in the image). It must exist when the service starts |
| `WORKSPACE_CWD` | the working directory, relative to the root (default: the root). The `bash` starts here and the search for the repository's `AGENTS.md` goes up from here |

Code: `apps/agent-service/src/workspace/`. Tools: `read`, `edit`, `write`, `bash`, `grep` (ripgrep), `find` (fd), `ls`.

- **Confinement.** Every path of the file tools is resolved with `realpath` (the longest existing prefix, a dangling symlink followed to
  its target) and must stay inside `WORKSPACE_ROOT`: `..`, an absolute path from outside and a symlink that leaves are refused with
  `outside the workspace`. `grep` and `find` do not follow symlinks. **`bash` is not confined by path**: it is a shell, and the container
  is its sandbox (no root, no capabilities, only the service port exposed, the workspace volume as the only place worth writing).
- **Read before you edit.** `edit` and `write` on a file that exists need a `read` of it in this run (a partial read counts) and fail if
  its size or hash changed since (the modification time alone does not count). The state lives as long as the run: **a resumed run
  starts empty and must read again before editing.** Creating a new file needs nothing.
- **`edit`** takes `path` and `edits: [{old_text, new_text}]` (also a single `old_text`/`new_text`), all matched against the original
  file, each `old_text` once and without overlap. More than one place fails with the count (`Found 2 occurrences of old_text in ...`). The
  tolerant match (curly quotes, dashes, trailing spaces) is ported from pi's `edit-diff.js`; CRLF and BOM are kept. `.git`, `.env*` (but
  `.env.example`) and `node_modules` are refused by `edit` and `write`.
- **Output cut** (ported from `truncate.js`): 2,000 lines or 50 KB. `read` keeps the beginning and says where to continue
  (`offset=`); `bash` keeps the end and writes the whole text to a file (`Full output: <path>`) that `read`, `grep`, `find` and `ls` can open
  but nothing can write (a per-run folder in the temporary directory, removed when the run ends, capped at 64 MB).
- **Write queue** per file (`file-mutation-queue.ts`): two tools on the same file (or on a symlink and its target) run one after the other.
- **`bash`**: `timeout` in seconds (default 120, at most 3600). The shell runs in its own process group: a timeout or a cancellation of
  the run kills the whole tree (`SIGKILL` to the group), also what the command started in the background. The command gets a minimal
  environment (`PATH`, `HOME`, `LANG`...), **never** the keys of the service. A destructive command (`rm -rf` outside
  `/tmp`, `sudo`, `git push --force`, `git reset --hard`, `git clean -f`, `dd`, `mkfs`, `chmod -R`, `find -delete`, `xargs rm -rf`, inside `bash -c`
  or `eval` too) is refused with the reason as the error of the tool, and nothing runs. The list is ported from `permission-gate.ts` of
  the toolcraft. The gate runs **inside the tool**, not in the loop's `beforeToolCall`: a run resumed by `runLoop` and the codemode (phase
  10) call the tool itself, and a hook of the loop would not see those calls.
- **The repository's instructions.** The `AGENTS.md` (or `CLAUDE.md`, one per folder) from the working directory up to the root, the
  outermost first, ported from pi's `loadProjectContextFiles`. 32 KB at most in all; above that the beginning goes in with a notice. A file
  that is a symlink to outside the workspace is ignored. They are the **last** thing in the prompt, after the capabilities and the skills.
  With the box's default (`WORKSPACE_CWD` unset) only the root's file is read: set `WORKSPACE_CWD` to the repository folder.
- **Not yet**: the output of a running `bash` is not streamed to the owner (the loop does not forward the update of a tool in progress; it
  needs a new update type in `packages/contracts`), and there is no repository cloning (out of scope of the spec).

### Running the image

```bash
AGENT_SERVICE_TOKEN=$(openssl rand -hex 24) docker compose -f apps/agent-service/compose.yaml up --build
curl http://127.0.0.1:3800/health        # {"ok":true}
docker compose -f apps/agent-service/compose.yaml down    # keeps the workspace volume; add -v to drop it
```

The image (`ops/production/dockerfiles.test.mjs` keeps its Node base, pnpm and turbo in step with the other four): Node 24, the compiled
service (`@repo/agents` and `apps/agent-service` `dist`), and next to it **the three folders the service reads from disk: `roles/`,
`config/` and `skills/`** (without them it does not start), plus `git`, `ripgrep`, `fd` (`fdfind` linked as `fd`), `bash`, the Debian
`chromium` and `npx` (the browser of the `coder` now lives in the box image, not here: see `docs/runbook/agent-box.md`). It runs as uid 1000, listens on `0.0.0.0:3800` and only that port is published (the compose binds it to `127.0.0.1`). The
`CMD` goes through the 1Password loader (`ONEPASSWORD_SCOPE=agent-service-runtime`); the compose replaces it with the plain `node` command
and takes the secrets from its environment.

### The box in production

`ops/production/agent-service.yaml` is a Deployment, a Service, a 5 Gi workspace volume and two NetworkPolicies: `agent-service-from-api-only`
(worker, which lives in the API pod, to the service on 3800) and `mcp-from-agent-service` (service to `apps/mcp` on 3003, in addition to
`mcp-from-api-only`). **Nothing was applied and `deploy-release.sh` does not know it**: it still builds four images. To turn it on, after
review: build `braid-agent-service:<sha>` and import it into the k3s containerd as the others, `sed` the `REPLACE_SHA`, `kubectl apply -f`
it, put `AGENT_SERVICE_TOKEN`, the provider keys and the MCP keys in the `agent-service-runtime` scope of 1Password, and only then set
`AGENT_SERVICE_URL=http://agent-service.braid.svc.cluster.local:3800` (and the same token) in the API pod, with `AGENT_RUN_TOKEN_SECRET`
in the three of them as in "The app tools". Without the box in the cluster the `coder` role runs as `researcher`.

## Role skills

`apps/agent-service/skills/<name>/SKILL.md` (frontmatter `name`, equal to the folder, and `description`), versioned with the service
and read once at startup; an invalid skill, or a role that lists one that is not there, stops the service. Each role lists its own in
`skills` (`roles/catalog.ts`); when the list is not empty the service adds the `skills` capability **last**: the prompt gets the name and
description of each skill (never a path) and the tool `read_skill(name, path?)` returns the body of the skill or one of its files.

- **Confinement**: `path` is relative to the skill folder. An absolute path, any `..`, a null byte and any symlink on the way
  (file or folder, even one that points inside) are refused; the `realpath` must stay inside the folder. A file over 100 KB is refused.
- **A skill outside the role** answers an error that lists the ones the role has, even if the folder has it.
- **Scripts**: a skill with a `scripts/` folder is only allowed in a role with `requires: ["workspace"]` (`assertRoleSkills`, at startup).
- **Not the owner's skills**: these are not the `AGENT_FILES_DIR` skills (ADR 0005), which the owner edits in the app.
- **What was chosen** from `~/.pi/agent/skills`: only `web-research`, rewritten for the tools the roles have (no `obscura`,
  `agent-browser`, `/tmp` or shell). Its last section, on the `codemode` helpers, is only valid because every role that lists it has `codemode` (a test checks it).

## External MCP servers (the `mcp` capability)

`apps/agent-service/config/mcp.json` (same shape as `~/.pi/agent/mcp.json`, **no secrets**: values are `${VAR}` or
`${VAR:-default}` read from the service environment, scope `agent-service-runtime`). Servers: `exa`, `context7` (HTTP), `firecrawl`,
`github` (HTTP, personal token), `ai-memory` (HTTP, `AI_MEMORY_URL`) and `braid` (the `apps/mcp`:
placeholder `BRAID_MCP_URL`/`BRAID_MCP_TOKEN`, owned by the `app` capability, never connected by `mcp`).

- A run asks for it with `mcp` among the capabilities of its role. It connects only the servers of the role (`mcpServers` in `roles/catalog.ts`), in parallel, 10 s each
  (`mcp/capability.ts`); `McpRuntime.serversFor`, when set, overrides the role (tests). A start with no role gets every server of the file but `braid`.
- Tools are named `mcp__<server>__<tool>` (`createMcpToolName` of `@earendil-works/pi-mcp`, which also handles the 64-character limit and
  collisions). A server with `"prefixTools": false` keeps the tool names it declares (only `braid`).
- A result over 20 KB comes back cut in the middle, with a note that tells the model to ask for less.
- The tool list of each server is kept in memory for 10 minutes (`mcp/tool-list-cache.ts`, one per service, keyed by the resolved
  server so another URL or token never gets it).
- A server with a missing `${VAR}` or that is down does not fail the run: the service sends `update {capability.unavailable,
  name: "mcp:<server>", reason}` (`missing_env: VAR`, `timeout`, `connect_failed: ...`; never a value) and goes on without it. A connected one
  sends `update {mcp.connected, server, tools}`. The worker writes both to the run log; no screen shows them yet (the "Processo" tab and the
  Android app ignore update types they do not know).
- stdio servers get a minimal environment (`PATH`, `HOME`...) plus what the config declares, never the service keys. One
  process per server per run, in its own process group. At the end or the cancel of the run (and when the socket drops) the capability
  closes the stdin and, after 5 s, kills the whole tree (`npx` and what it started).

## Codemode (the `codemode` capability)

`researcher` and `coder` have the tool `codemode(code)` (`src/codemode/`, ADR 0054): a script that calls the tools of the other **active**
capabilities as `async` functions, in the `InlineCodemodeSandbox` of `@earendil-works/pi-codemode` 1.9.1 (QuickJS in wasm, 256 MB, 120 s,
`// @options: {"max_output_tokens", "timeout_ms"}`). The prompt carries the `renderDeclarations` of the tools (above 24,000 characters only
the names, and the script reads `ALL_TOOLS`).

- **Left out**: `codemode`, `ask_user`, the tools of the `app` capability that are not `readOnlyHint: true` in the `apps/mcp` and the tools of an external `mcp` server
  that are not `readOnlyHint: true` either, unless the server is marked `"readOnly": true` in `apps/agent-service/config/mcp.json` (exa, context7, firecrawl and ai-memory are; a tool that declares `readOnlyHint: false` is still a write) (an unannotated one counts as a write; the loop never replays it after a restart, `replay: "never"`). They exist in the VM only to answer `<tool> writes to the app's domain ... call it directly as a tool`; the call is
  `blocked` in the manifest and never reaches the tool. `CodemodeCapabilityOptions.guard` runs before every inner call: **the box wires it** (`workspace/codemode.ts`)
  with the same destructive-command gate of `bash` and the protected paths of `edit`/`write`: a script that calls them gets a `blocked` call in the
  manifest, and nothing runs (the tools enforce the same rules too).
- **Idempotency**: inner call number `n` (in the order the script issued it) runs the tool with the id `<toolCallId>:<n>`, so the app MCP gets
  `idempotency-key: <runId>:<toolCallId>:<n>`. A resume repeats the whole script and each call carries the same key.
- **The result** ends with `<codemode_provenance>` (ported from the toolcraft): each inner call (`#n tool args status size`), and for each value
  of the result the call it came from (`$.field = "x" <- #1`; `ambiguous` when two calls returned the same data; `computed by the script`),
  plus swallowed errors, the cut and the `$clip` clips. Helpers `$unwrap`, `$json`, `$clip`, `$keep`, `$settled` are appended to the script.
- **Limits**: the package's own (`MAX_OUTPUT_CHARS`, `MAX_OUTPUT_ITEMS`, `MAX_STORE_VALUE_CHARS`, `MAX_STORE_TOTAL_CHARS`) fail the script with
  its own error; the output budget (10,000 tokens) keeps the head and the tail and says `Warning: truncated output`. There is no file with
  the full text (the service has no disk).
- **State**: `store()`/`load()` live inside one script only (each script starts empty, so a resumed script behaves like the original). `$keep` needs `tools.write` (the `workspace` capability) and `keepDir`: in the box it writes to `<WORKSPACE_ROOT>/.codemode/<toolCallId>/<label>-<n>.json|txt` and returns the path (add `.codemode/` to the repository's `.gitignore`); outside the box it says what is missing.

## Where the code is

- `packages/agents/src/run-loop.ts`: `runLoop`, the loop with no database. `run-agent.ts` is `runLoop` plus the log writer
  (`run-log-writer.ts`); the service runs the same `runLoop` on the other side of the socket.
- `apps/worker/src/agents/agent-service/remote-agent-runner.ts`: `runRemoteAgent` (the `RemoteAgentRunner`), the persistence
  half in the worker.
- `apps/agent-service/src`: `server.ts` (HTTP and WebSocket, Bearer), `session.ts` (one run), `roles/` (the role catalog), `capabilities/`, `mcp/` (the MCP client).
- Tests: `apps/agent-service/src/*.test.ts` (the service on a raw socket) and `test/agent-service/` (the worker and the service
  together, with the scripted provider: the cases of `run-agent.integration.test.ts` through the remote path, and the crash
  cases). Run them with `pnpm test:integration --project agent-service`.
