# The agent service (`apps/agent-service`)

Design: [`docs/tdd/servico-do-agente.md`](../tdd/servico-do-agente.md), [ADR 0050](../adr/0050-servico-do-agente-sem-estado.md).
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
(`{userId, runId, projectId, role, exp}`, HMAC-SHA256 with `AGENT_RUN_TOKEN_SECRET`, valid for one hour, a new one on each `start`) and sends it in
`start.mcpToken`; `apps/mcp` (which has the same secret) acts as that user and nobody else. Every tool call carries
`idempotency-key: <runId>:<toolCallId>`, which the MCP forwards to the API: a call repeated by a resumption (the same `toolCallId`)
returns the first result and creates nothing. Without the secret in the worker the service has only the capabilities with no
domain: **do not set `AGENT_SERVICE_URL` where the agent needs the task and artifact tools unless the secret and `BRAID_MCP_URL`
are set too.**
The rule is one-way and strict: **`AGENT_RUN_TOKEN_SECRET` in the worker requires `BRAID_MCP_URL` in the service** (and the same secret in `apps/mcp`).
The worker then asks for `app` on every remote `start`; a service without the URL does not know the capability and ends each run with a
non-retryable error (`The agent service has no capability "app"`), and an MCP with another secret answers 401 to every tool call.
A token lasts one hour: a single attempt longer than that gets 401 on its later tool calls until the next `start`. If the service has the MCP configured but cannot reach it, the run ends with a retryable error (it never runs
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
| capabilities (prompt order) | `app`, `ask-user` | + `web-access`, `sub-agent`, `mcp` | the same as `researcher`; `workspace` (phase 9) and `codemode` (phase 10) join them |
| MCP servers | none | `exa`, `context7`, `firecrawl` | + `playwright`, `github`, `ai-memory` (read tools only) |
| `maxTurns` | 40 | 40 | 150 |
| compaction | 80% of the window, keep 20k | the same | the same, keep 40k |

- **Instructions**: `apps/agent-service/roles/<role>/AGENTS.md`, read once at startup (a missing file stops the service). They
  open the system prompt; the instructions of the active capabilities follow, in the order above (fixed, for the prompt cache).
  The skill list (phase 6, below) and the repository `AGENTS.md` (phase 9) come after them, as capabilities that are listed last.
  Whoever builds the image (phase 9) must copy `roles/`, `config/` and `skills/` next to `dist/`.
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
`playwright` (stdio, `npx`), `github` (HTTP, personal token), `ai-memory` (HTTP, `AI_MEMORY_URL`) and `braid` (the `apps/mcp`:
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
- stdio servers get a minimal environment (`PATH`, `HOME`, `PLAYWRIGHT_*`...) plus what the config declares, never the service keys. One
  process per server per run, in its own process group. At the end or the cancel of the run (and when the socket drops) the capability
  closes the stdin and, after 5 s, kills the whole tree (`npx` and what it started).

## Codemode (the `codemode` capability)

`researcher` and `coder` have the tool `codemode(code)` (`src/codemode/`, ADR 0054): a script that calls the tools of the other **active**
capabilities as `async` functions, in the `InlineCodemodeSandbox` of `@earendil-works/pi-codemode` 1.9.1 (QuickJS in wasm, 256 MB, 120 s,
`// @options: {"max_output_tokens", "timeout_ms"}`). The prompt carries the `renderDeclarations` of the tools (above 24,000 characters only
the names, and the script reads `ALL_TOOLS`).

- **Left out**: `codemode`, `ask_user` and the tools of the `app` capability that are not `readOnlyHint: true` in the `apps/mcp` (an unannotated
  one counts as a write). They exist in the VM only to answer `<tool> writes to the app's domain ... call it directly as a tool`; the call is
  `blocked` in the manifest and never reaches the tool. `CodemodeCapabilityOptions.guard` runs before every inner call: **the `workspace` role
  must pass its destructive-command gate there too**, or a script would go around it.
- **Idempotency**: inner call number `n` (in the order the script issued it) runs the tool with the id `<toolCallId>:<n>`, so the app MCP gets
  `idempotency-key: <runId>:<toolCallId>:<n>`. A resume repeats the whole script and each call carries the same key.
- **The result** ends with `<codemode_provenance>` (ported from the toolcraft): each inner call (`#n tool args status size`), and for each value
  of the result the call it came from (`$.field = "x" <- #1`; `ambiguous` when two calls returned the same data; `computed by the script`),
  plus swallowed errors, the cut and the `$clip` clips. Helpers `$unwrap`, `$json`, `$clip`, `$keep`, `$settled` are appended to the script.
- **Limits**: the package's own (`MAX_OUTPUT_CHARS`, `MAX_OUTPUT_ITEMS`, `MAX_STORE_VALUE_CHARS`, `MAX_STORE_TOTAL_CHARS`) fail the script with
  its own error; the output budget (10,000 tokens) keeps the head and the tail and says `Warning: truncated output`. There is no file with
  the full text (the service has no disk).
- **State**: `store()`/`load()` live inside one script only (each script starts empty, so a resumed script behaves like the original). `$keep` needs `tools.write` (the `workspace` capability) and `keepDir`, which nobody wires yet.

## Where the code is

- `packages/agents/src/run-loop.ts`: `runLoop`, the loop with no database. `run-agent.ts` is `runLoop` plus the log writer
  (`run-log-writer.ts`); the service runs the same `runLoop` on the other side of the socket.
- `apps/worker/src/agents/agent-service/remote-agent-runner.ts`: `runRemoteAgent` (the `RemoteAgentRunner`), the persistence
  half in the worker.
- `apps/agent-service/src`: `server.ts` (HTTP and WebSocket, Bearer), `session.ts` (one run), `roles/` (the role catalog), `capabilities/`, `mcp/` (the MCP client).
- Tests: `apps/agent-service/src/*.test.ts` (the service on a raw socket) and `test/agent-service/` (the worker and the service
  together, with the scripted provider: the cases of `run-agent.integration.test.ts` through the remote path, and the crash
  cases). Run them with `pnpm test:integration --project agent-service`.
