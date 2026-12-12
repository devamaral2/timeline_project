# Agent runs: create, follow, cancel

`agent_runs` is the first vertical slice of the agents runtime (#351): the API opens a run, the worker runs it, the
agent writes tasks and artifacts in `app.db`, and the client follows it live. The two databases never meet in SQL:
`agents.db` holds the run, its log and its job; `app.db` holds the product data. The API composes the two.

## Endpoints (`apps/api`, behind `AgentRuntimeClient`)

| Operation | Notes |
| --- | --- |
| `POST /api/agent-runs` | Body `{ prompt, projectId? }`. 201 with the queued run. `Idempotency-Key` is honoured. An unknown project is 404. |
| `GET /api/agent-runs?projectId=&limit=` | The caller's runs, newest first. |
| `GET /api/agent-runs/:runId` | The run, its project, and the tasks and artifacts whose `created_by_run_id` is the run. |
| `POST /api/agent-runs/:runId/cancel` | `{ outcome: "cancelled" \| "requested" \| "finished", maxLatencyMs }`. |
| `GET /api/agent-runs/:runId/updates?after=&limit=` | The log as pages, same cursor as the stream. |
| `GET /api/agent-runs/:runId/stream` | SSE (`text/event-stream`). |

Without `AGENTS_DATABASE_PATH` opened, every route answers 503 instead of failing at boot. The API only imports
`@repo/agents/store` (no pi). "Update" is the API vocabulary for a log row; the other word stays inside `packages/agents`.

The detail is two independent reads joined in `GetAgentRunUseCase`: the project, and the ids of the tasks and
artifacts created by the run (`CreatedByRunQuery` on `app.db`) turned into cards. Nothing joins `agents.db` and
`app.db`.

## The SSE stream

- Each frame carries `id: <seq>` and `data: <AgentRunUpdate JSON>`. There is no field line for the type: it is
  inside the JSON (`run.queued`, `message`, `text`, `tool.started`, `run.resumed`, `run.finished`, ...).
- The cursor is the `seq` of the log row. The server reads `seq > cursor` from `agents.db` every 250 ms (no broker, no
  extra port). The cursor comes from the `Last-Event-ID` header (what `EventSource` sends on its own when it
  reconnects) and, failing that, from `?after=`. A reconnect gets everything it missed, in order, once.
- The stream closes by itself right after `run.finished`. Asking for the stream of a finished run with nothing after the
  cursor answers **204**, which `EventSource` reads as "do not reconnect".
- `: keep-alive` comments are sent every 15 s without updates, and `retry: 2000` is announced on open.
- Rows the client must not see (the system prompt) advance the cursor but are not sent.
- Closing the API ends open streams at once (a `preClose` hook aborts them); a client that leaves aborts its stream.

## Cancelling

A queued run is cancelled on the spot (`outcome: "cancelled"`, `maxLatencyMs: 0`). A running run lives in the worker,
another process: the API writes `cancel_requested` and the worker sees it on the job heartbeat, every third of the
lease (`WORKER_AGENTS_LEASE_MS`, 60 s by default, so 20 s). The response is `outcome: "requested"` with
`maxLatencyMs = floor(lease / 3)`, so the client can say how long it may take. The API and the worker must run with the
same lease value for that number to be true (they do inside the one container).

## Writes to `app.db` and late workers

The fencing token protects `agents.db` only: a worker that lost its lease cannot write the log or close the job. Its
writes to `app.db` are made safe by the idempotency key, `sha256(runId:toolCallId)`, on every task and artifact the
agent creates (`created_by_run_id` is set too). A retry, a resumed run or a worker that wakes up late replays the same
tool call, hits the same key, and gets the row that already exists. The tests that prove it:
`test/agent-runs/agent-runs.test.ts` (crash after the write, late worker) and
`packages/domain/src/persistence/integration/agent-workspace.integration.test.ts`.

## The model

`AGENT_LLM_PROVIDER` and `AGENT_LLM_MODEL` (a pi provider id and model id; the credential is the provider's usual
environment variable, e.g. `OPENROUTER_API_KEY`) choose the model of the general agent. With either one missing, the
worker still starts, logs a warning, and fails each run with a clear, non-retryable error naming the two variables.
Nothing is read from code; tests use pi's scripted provider.

## Through the proxies (checked on 2026-12-11)

Chain observed with `curl -N` against a run held open: real API, then the Next rewrite (`/api/:path*`, run with
`next dev --webpack`), then Caddy `reverse_proxy` (same directive the worktree aliases use). Frames reached the client
as written, 10 s apart, at every hop; with `Accept-Encoding: gzip` there was no `Content-Encoding` (the response is
`Cache-Control: no-cache, no-transform`) and `: keep-alive` arrived every 15 s. The auth gateway hop is covered by
`apps/auth/src/server/proxy.routes.test.ts` (first frame before the upstream ends, client disconnect aborts the
upstream). What this does **not** cover and needs a look at the first production rollout:

- Traefik: the manifests in this repo configure no `Buffering` middleware and no response timeout, so nothing should
  hold the stream; confirm with `curl -N` against production once.
- Cloudflare: responses without data for about 100 s are closed with a 524 on the standard plans; the 15 s keep-alive
  stays well inside that. Cloudflare passes `text/event-stream` through without buffering; if a stream ever arrives all at
  once, check for a Cloudflare rule that compresses or rewrites it.
- The browser authenticates through the cookie that `apps/web/src/proxy.ts` turns into `Authorization: Bearer`, so a
  same-origin `EventSource` works; it cannot set headers, which is why the cursor also exists as `?after=`.
