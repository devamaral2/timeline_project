# Agent runs: create, follow, cancel

`agent_runs` is the first vertical slice of the agents runtime (#351): the API opens a run, the worker runs it, the
agent writes tasks and artifacts in `app.db`, and the client follows it live. The two databases never meet in SQL:
`agents.db` holds the run, its log and its job; `app.db` holds the product data. The API composes the two.

## Endpoints (`apps/api`, behind `AgentRuntimeClient`)

| Operation | Notes |
| --- | --- |
| `POST /api/agent-runs` | Body `{ prompt, projectId?, conversationId?, threadId? }`. 201 with the queued run, which always has a project (the one named, the conversation's, or the caller's default) and a `threadId`. `Idempotency-Key` is honoured. An unknown project is 404. With `conversationId` the run is the next turn of that conversation (see "Conversations" below). |
| `GET /api/agent-runs?projectId=&limit=` | The caller's runs, newest first. |
| `GET /api/agent-runs/:runId` | The run, its project, and the tasks and artifacts whose `created_by_run_id` is the run. |
| `POST /api/agent-runs/:runId/cancel` | `{ outcome: "cancelled" \| "requested" \| "finished", maxLatencyMs }`. |
| `PUT /api/agent-runs/:runId/situation` | Compat route (ADR 0045). Body `{ situation: "to_review" \| "bookmarked" \| "reviewed" }` (validated by `assertSituationBody`). Written to the **thread** of the run (`reviewed` clears it); answers 200 with the `AgentRunDto` carrying the derived `meta.situation`. Another user's or unknown run is 404, a bad value or an extra field 400, a run still `queued`/`running` 409 (only a finished run has a situation, as with tasks). The last write wins. |
| `GET /api/agent-runs/:runId/updates?after=&limit=` | The log as pages, same cursor as the stream. |
| `GET /api/agent-runs/:runId/stream` | SSE (`text/event-stream`). |

Every `AgentRunDto` (list, detail, create, situation) carries `phase` (`string | null`, the fine state inside `status`, for
example `awaiting_transcription`), `conversationId` (`string | null`) and `meta`, a typed object whose keys are all
optional: `title`, `situation` (`to_review|bookmarked|reviewed`), `url`, `scheduledTaskId`, `attempt`. `agents.db` keeps
`meta` as free json; `toAgentRunDto` reduces it to the known keys with the right type (an unknown key or a value of the
wrong type, say `situation: "garbage"`, is dropped, so a response always passes `agentRunSchema`).

Without `AGENTS_DATABASE_PATH` opened, every route answers 503 instead of failing at boot. The API only imports
`@repo/agents/store` (no pi). "Update" is the API vocabulary for a log row; the other word stays inside `packages/agents`.

### Threads (ADR 0045)

Every run belongs to a thread (`agent_runs.thread_id`, migration 0002 of `agents.db`, enforced by two triggers) and has a
project. `insertRun` picks the thread, in this order: the `threadId` asked for; the conversation (thread id = conversation
id, so the `requestId`/`sessionId` of the clients do not change); the thread of the run that caused it (`originRunId`, same
user: the food calculation a chat turn created); the routine thread of the agent (one per scheduled task, id = agent id, one
run per firing); otherwise a new thread whose id is the first run id. The project is the one named or, without one, the
caller's default (`defaultProject(userId)`, injected into the store: the `Geral` project, created on demand; tasks and artifacts the agent creates without a project still land in the personal `diario`).

| Operation | Notes |
| --- | --- |
| `GET /api/threads?situation=&projectId=&limit=&cursor=` | The caller's threads, latest activity first (`situation` is one of the four; `none` is gone and answers 400). `ThreadDto` carries `situation` (never null), `schedule` (`null` for an ordinary thread, else `{ mode: "once" \| "repeat" \| "cron", nextRunAt }`: `repeat`/`cron` is a routine, `once` a scheduled thread that has not fired yet), the `status`/`phase`/`lastRun` of the last run and `runCount`. |
| `GET /api/threads/:threadId` | The thread with its runs, oldest first (the 200 most recent). Another user's or unknown id is 404. For a scheduled thread `schedule` is the detail `{ mode, nextRunAt, awaitingActivation, rule, description, agentName }` (Agenda, Próximo disparo, Agente). |
| `PUT /api/threads/:threadId/situation` | Body `{ situation: "awaiting_review" \| "reserved" \| "finished" }`. `null` and `routines` are 400. A thread whose schedule is still standing (`schedule !== null`) answers 409: the way out is cancelling the routine. Last write wins; answers the thread detail. |
| `DELETE /api/requests/scheduled/:taskId` | Cancels the scheduled task (ADR 0045): it stops firing, the thread goes to `finished` and its runs stay (the agent is removed with `runs: "keep"`). |
| `POST /api/requests/scheduled/:taskId/activation` | The person activates a scheduled task that an agent created or edited (ADR 0081): session only, 204; checks the limit of 20 active (409 `scheduled_limit`) and counts the next run from now (a one-time task whose time has passed is refused with 400). Until then the task has status `awaiting_activation`, no `nextRunAt`, `schedule.awaitingActivation: true` in the thread, and "Executar agora" (`/runs`, session only) runs it once without activating it. |

Every thread is born in `awaiting_review` (a NULL row reads as such; there is no data migration). A recurring scheduled task's
thread lives in `routines`, a `mode: "once"` one in `reserved` until it fires and finishes (`promoteFinishedOnce`, the same
"finished" rule as the schedule's own state), then it is an ordinary `awaiting_review` thread.

The old routes are compat and point at the thread: `PUT /api/agent-runs/:id/situation` and `PUT /api/requests/:id/skip-review`
write `to_review` → `awaiting_review`, `bookmarked` → `reserved`, `reviewed` → `finished`, and answer 409 for a scheduled
thread. Reads translate back (`RequestDto.skipReview` / `bookmarked` / `situation` and the `meta.situation` of a finished run:
`awaiting_review` → `to_review`, `reserved` → `bookmarked`, `finished`/`routines` → `reviewed`), so Android and desktop keep
working without a contract change; what changes for them is that a freshly finished run now reads `to_review` (and `skipReview`
false) because every thread is born in `awaiting_review`. A new message in a conversation moves `reserved` and `finished` back
to `awaiting_review`. The `send_conversation_to_review` tool of the worker sets `awaiting_review`.

To check by hand: `sqlite3 .data/agents.sqlite "select count(*) from agent_runs where thread_id is null"` must be 0, and
`select kind, situation, count(*) from agent_threads group by 1, 2` shows what migration 0002 made of the old data.

### Awaiting an answer (`awaiting_user`, ADR 0046)

A run can be `awaiting_user`: the agent stopped on a question and only goes on when the person answers. It is not terminal (`finished_at` stays null), the worker does not drive it, and it is not cancellable
like a running one (`POST /api/agent-runs/:id/cancel` is 409). The idle sweep (`listIdle`) ignores it on purpose. The status of
a thread is still the one of its last run, so the person's next message opens a new run and the thread goes back to
`queued`/`running` with no write. Jobs keep five statuses; only runs have `awaiting_user` (migration 0003 rebuilt `agent_runs`).

Published clients (Android and desktop before this status) do not know the value, so the API translates it unless the client
says it does:

| Route | What an old client gets | What a client sending `?acceptStatus=awaiting_user` gets |
| --- | --- | --- |
| `GET /api/agent-runs`, `GET /api/agent-runs/:id`, `PUT /api/agent-runs/:id/situation` | `status: "succeeded"`, `phase: <its phase or "waiting">` | `status: "awaiting_user"` |
| `GET /api/requests*` | `status: "waiting"` (what the request API already used for "the agent asked") | the same: this API has no new value |
| `GET /api/threads*` | the real value (the routes are new, no published client reads them) | the real value |

To check by hand: `sqlite3 .data/agents.sqlite "select status, count(*) from agent_runs group by 1"` shows if any run is
`awaiting_user`; `curl -H "Authorization: Bearer ..." "$API/api/agent-runs/<id>"` must return `succeeded`/`waiting` and the
same call with `?acceptStatus=awaiting_user` the real status. The translation goes away when the old clients do.

#### How a run gets there and leaves (`ask_user`)

Only the chat agent (a `chat-turn` run of a conversation, any destination that builds a pi agent: general agent, write, model
mode) has the `ask_user` tool; scheduled runs, AI edits and the other kinds never do, and `claude_code` turns do not have it
yet. The tool stores `{ question, toolCallId }` in `agent_runs.meta.askUser` and ends the turn: the question becomes the last
assistant message of the log and `result.text`, the job closes `succeeded` and the run closes `awaiting_user` with
`finished_at` null and a `run.finished` update whose `status` is `awaiting_user`. The situation of the thread does not change.
A chat turn that merely ends with a "?" in its text is `succeeded`: only the tool call counts.

The person's next message (`POST /api/requests` with the same conversation, `AgentsStore.enqueueTurn`) creates the next run and,
in the same transaction, closes every `awaiting_user` run of that conversation as `succeeded`, with `finished_at` = when the run
stopped (its `updated_at`), so old questions never stay "waiting" in the history. Repeating the same `turnId` creates nothing and
closes nothing. There is no expiry: a question nobody answers stays `awaiting_user`.

To check by hand (with an `awaiting_user` run in the thread):

```
sqlite3 .data/agents.sqlite "select id, status, finished_at is null as open, json_extract(meta,'$.askUser.question') from agent_runs where status = 'awaiting_user'"
curl -H "Authorization: Bearer ..." "$API/api/agent-runs/<id>/updates"
```

The first shows the question and `open = 1`; the last update of the second is `run.finished` with `status: "awaiting_user"`, right after a
`message` from the assistant whose text is the question. `GET /api/threads/<conversationId>`
returns the thread with `lastRun.status = "awaiting_user"` and its `situation` as before. After the answer is sent, the same
first query no longer lists the old run (it is `succeeded`, `finished_at` filled) and the thread shows the new run's status.
The automated check is `apps/worker/src/agents/chat-turn/ask-user/ask-user.integration.test.ts` and
`packages/agents/src/awaiting-user.integration.test.ts`.

### Conversations (`conversationId`)

`POST /api/agent-runs` with `conversationId` goes through the store's turn path (`AgentsStore.enqueueTurn`, through
`AgentRuntimeClient.createTurn`): the job gets `concurrency_key` = the conversation id, so the turns of one conversation
run one at a time, in order (conversations run in parallel with each other), and the conversation is touched
(`updated_at`). Rules:

- The conversation must exist, belong to the caller and be of kind `chat`. A missing id, another user's conversation and a
  `local` one (the desktop's local chat, reported from outside) all answer the same 404 `Conversation not found`, so the
  route never leaks that an id exists. There is no implicit creation: the store generates conversation ids, and the route
  would need a way to ask for a new one.
- The turn takes the project of the conversation. A body `projectId` that differs is 400 (never dropped silently); the same
  one is accepted.
- The turn keeps the run `kind` of a loose run (`general-agent`, payload `{ prompt }`), so the handler that exists today
  runs it. The `Idempotency-Key` header is the dedupe key of the job (`turnId`): the same key returns the same turn (the
  HTTP layer replays the stored response first; the store dedupe is the second line of defense, for example after a
  released key). Without the header each call is a new turn (a random id).
- Delivered here: the route, the link and the ordering. Not delivered: the turn "remembering" the earlier ones. Only the
  `chat-turn` handler (`apps/worker/src/agents/chat-turn/context.ts`, payload `{ text, route, ... }`) reads the final text of
  the earlier turns of the `conversation_id`; `general-agent` does not. A turn created by this route is a `general-agent`
  run (payload `{ prompt }`), so it has no memory yet. Which kind this route should create for a conversation (`chat-turn`
  needs a `route`) is an open decision.
- This route does not create conversations. The ones that do are the compat chat routes below (`POST /api/requests`,
  `POST /api/requests/model`), which create `chat-turn` runs (kind `chat-turn`, payload `{ text, route, context?, model? }`).

### Reading `/api/requests` (the compat read model)

`GET /api/requests?limit=` (default 20, at most 50) returns the conversations and the standalone runs (voice, edit, food,
transcription, saved content) of the caller, **ordered by last activity** (`updatedAt` of the request, the id breaks ties), so an
old conversation that got a new turn stays inside the window of the drawer and the lists. The read is bounded, whatever the size of
the history: the source lists at most `limit` conversations and `limit` runs per kind, merges them by activity and builds only
the `limit` most active; for each one the list reads at most `LIST_UPDATE_LIMIT` (1000) rows of the log of its last turn. The detail
`GET /api/requests/:id` returns at most `DETAIL_TURN_LIMIT` (200) turns, the most recent, and `DETAIL_UPDATE_LIMIT` (10,000) log
rows per turn (`apps/api/src/api-core/requests/compat/request-read-model.ts`).

### Chat creation on `/api/requests` (S20, the only path since the S22b cutover)

`POST /api/requests` and `POST /api/requests/model` are the routes in
`apps/api/src/features/start-request/start-request.route.ts` and `start-model-request/start-model-request.route.ts`
(use case `StartChatRequests`, `api-core/requests/start-chat-requests.ts`).
Since the cutover (S22b) there is no `requestCreation` switch and no legacy route: these are the routes in the table of
`composition-root.ts`, and without `agentsDatabasePath` (no `agents.db`) they answer 503. See "Cutover (S22b)" below.

- No `sessionId`: a new `chat` conversation (title empty: the title step of the worker names it) and its first turn. With the
  conversation id (the clients send the `requestId` they got back, as `sessionId`): the next turn of that conversation.
  The conversation id is the `requestId` of `POST /api/requests` and the `id` of the `RequestDto` of `/model` (202, the whole
  request as `GET /api/requests/:id` shows it). The id the MCP tools receive is the conversation id too.
- `clientMessageId` is the turn identity (`dedupe_key`); a new conversation is also keyed by it (`agent_conversations.external_key`),
  so a retried first message returns the same conversation, not a second empty one. One turn at a time per conversation
  (`concurrency_key` = conversation id): a message sent while a turn is open is accepted (202) and waits its turn.
- The model chosen in a turn is kept in the conversation `meta.model` and applies to the later ones; a message with another `model` switches the conversation from then on (the person's default model does not change, spec #434). On the steps route a
  `claude_code` choice is dropped (it only converses, ADR 0037). A `sessionId` that is a standalone run (voice, edit) opens a
  new conversation linked to it (`meta.sessionId`); a legacy request id is 404 (no production data to carry over).
- `/model` and `/api/requests` check a chosen model against the published provider catalog only (400, `code: model_retired`):
  a provider without the person's key is accepted and the run fails with `model_key_missing`. 403 on `/model` only for
  `claude_code` from whoever is not the machine owner, checked before the `claude` probe. `GET /api/requests/model/options`
  lists, by company, the models of the providers the person connected (404 when none), plus `claude_code` for that owner;
  `providerDefault` marks the connection `/claude`, `/openai` and `/openrouter` pick.
- The person's default model: `GET`/`PUT /api/ai/default-model` (session only). The worker decides each call's model with
  `decideModel` (`@repo/agents/catalog`): the conversation's choice, then the person's default. A run without a usable model
  fails, without retry, with `model_key_missing`, `model_key_refused`, `model_no_credit` (the provider takes the key, but it has no
  credit or reached its spending limit) or `model_retired` at the start of its error. A model that stops with nothing written
  because there was no room (`stopReason: "length"`: the prompt filled its context window, or the reply cap ran out) fails the run
  once with `model_no_room`; the instructions and tools of the `researcher` role alone took 33,000 tokens on 2026-12-28. A reply asks for at most
  `MAX_REPLY_TOKENS`: OpenRouter checks the balance against what was asked, not against what is used.
- A choice through OpenRouter may carry `noDataCollection: true` ("Não coletar meus dados"; the connection says so in the options, and
  any other provider refuses it with 400): `resolveProviderModel` adds `provider.data_collection: "deny"` to every call, on
  both OpenRouter APIs. Off, nothing is sent and the person's OpenRouter account settings apply. When no provider of the model
  qualifies (404 that names the data policy), the run fails once with `model_retired` and a text that says so; it never
  repeats the call without the requirement.
- The old chat route of the removed external agent no longer exists (S27): the server answers the generic 404 `Not Found`, like any unknown path.

The detail is two independent reads joined in `GetAgentRunUseCase`: the project, and the ids of the tasks and
artifacts created by the run (`CreatedByRunQuery` on `app.db`) turned into cards. Nothing joins `agents.db` and
`app.db`.

## Open run cap and queue turn (#546)

A person has at most `MAX_OPEN_RUNS_PER_USER` (10, `packages/agents/src/open-run-limit.ts`) jobs `queued` or `running`. It is
checked inside `enqueueInTransaction`, so every way of creating a run goes through it; past it the API answers `429` with
`code: "open_run_limit"` and a text for the person. Runs the system opens by itself (`systemOwned: true`: a schedule firing and its
retries, the transcription format follow-up, food generation, the first-visit toolkit guide) are neither counted nor refused.
Runs without a job (reported runs) and runs `awaiting_user` hold no slot.

`transcription` runs wait for the home computer, which may be off, so they are counted apart:
`MAX_PENDING_TRANSCRIPTIONS_PER_USER` (10), same `429` and `code`, with a text about videos waiting for transcription. Pending
videos never block a chat, and open runs never block asking for a video.

The queue picks one job at a time: the person with the fewest jobs running (of the kinds being claimed), then the one served
longest ago, then the oldest job. The order inside a conversation (`concurrency_key`) is unchanged.

## Request limits (#546)

- Body: `MCP_BODY_LIMIT_BYTES` (256 KiB) unless the operation declares `bodyLimit`; the request must arrive within 60 s
  (`apps/api/src/config/body-limits.ts`).
- Fields: every string has at most 20 000 characters and every list at most 1 000 items, checked by the route registrar
  (`apps/api/src/http/input-limits.ts`); `name`, `title` and `tags` are narrower, and an operation that needs more declares
  `inputLimits`. A new long field must be declared there, or it is refused with `400`.
- An error nobody mapped answers `500` with a generic text; the detail is only in the log.
- Codemode (worker): a script's `timeout_ms` is capped at 5 minutes and at most 2 scripts run at a time in the process. A
  script waiting for the person to give the screen back hands its turn over and does not take it again, so then more than 2
  may be alive (still bounded by the runs the worker runs at once).

## Free use: refused at creation, stopped by the step ceiling, given back on our failures

See [ADR 0068](../adr/0068-uso-gratis.md) and the [worker runbook](./worker.md#free-use-free_model_api_key-free_model-free_request_limit).

- At the limit, the routes that create a run (`/api/requests*`, `/api/agent-runs`) answer **403** with
  `{error, code: "free_limit_reached", used, limit}`. No run and no conversation are created.
- `run.error` starts with `free_step_limit:` (30 model calls of the agent) or `free_unavailable:` (no `FREE_MODEL_API_KEY` in
  the worker). Neither is retried.
- A free run that ends by a failure of the app gives the slot back, in the transaction that ends the run; the record stays,
  with `agent_usage.refunded_at`. Which ending spends it and which returns it is the table of ADR 0068
  (`packages/agents/src/free-slot.ts`). A reason nobody classified returns it and writes
  `Vaga gratis devolvida por um motivo sem classificacao: execucao=<runId> tipo=<kind> motivo=<code>` in the terminal of the
  process that ended the run (worker or API).

## A run stopped by prompt injection (`prompt_injection`)

The cheap model answered that some content from outside (web, external MCP, browser, Gmail, the computer's terminal and
files, an image or screenshot, or something the app stored that the agent reads) tries to give orders to the agent. The run ends as `failed` and is never retried, and a scheduled task is not armed
again for it. The content reaches neither the agent nor the transcript.

- `run.error` is `prompt_injection: <sentence for the person>`. The sentence says where the content came from, with the tool
  and the masked address; on `/api/requests*` the same sentence is the `message` of the request and `errorCode` is
  `prompt_injection`. The screens show it as plain text.
- **Where the owner reads the record** (there is no screen for it):
  - the run's log (`GET /api/agent-runs/{runId}/updates`): `content.blocked` `{source, tool, address?}`;
  - the worker's log, logger `ContentCheck`:
    `Conteudo barrado por prompt injection: execucao=<runId> origem=<source> ferramenta=<tool> endereco=<address>`.
- When the check gives **no answer** the run goes on without the content: the log gets `content.withheld`
  `{source, tool, address?, reason}` and the worker writes `Conteudo retido sem conferencia: ... motivo=<reason> ...`.
  Reasons: `no_key` (no `FREE_MODEL_API_KEY`), `no_provider` (none meets the privacy conditions), `key_refused` (the app's key
  was refused), `unavailable`, `timeout` and `out_of_list` (see the worker runbook).
- The jobs that cannot go on without the text (transcription formatting, entity edit, Composio guide) do not run the model when the check gave
  no answer: the run ends as `failed` with `content_unverified: <why>` (retried only for `unavailable` and `timeout`).

`source` is `web`, `mcp`, `browser`, `gmail`, `terminal` or `app` (content the app stored: the app's MCP, the domain capabilities, the lists and rows the agent reads, the target of an edit). Neither record carries the content; `address` is the URL, path or
message id the tool was asked for, masked by `@repo/sanitizer`.

## Secrets in the records, and how long outside content stays (#540)

**What is masked.** `@repo/sanitizer` (`maskSecrets`, `sanitizeEntry`) runs before anything is written to the update log, to
`agent_runs.result`/`error` and `agent_jobs.error`, before the compaction request and on its summary, and on every `Logger` line
(`maskLogPatterns`, registered by the API and the worker). It takes out only secrets with a known format: private keys, provider
keys and tokens, `Bearer`, a password inside a URL and `name=value` whose name says secret (`DB_PASSWORD=...`). Cards, CPF, phone
numbers, paths and phrases ("a senha é ...") stay: the app shows them. The exact-value mask of the loaded keys runs first.

- The log only accepts `Sanitized` entries: appending a raw payload does not compile (the payload type is `Sanitized`).
- Live text is masked across chunks (`createSecretStream`): the last word, and an open private key block, wait for the next
  chunk, at most `STREAM_HOLD_MAX_CHARS`; the end of the text releases everything.
- The model of the running attempt still sees the raw tool result. A resumed run reads the masked transcript. An unanswered
  tool call whose recorded arguments were masked is **not** run again: the model gets the "outcome unknown" notice.
- A provider binds each thinking block to what came before it, so a resumed run drops the thinking blocks after the first
  masked place (`withoutStaleThinking`). The `responses` APIs of OpenAI keep them: the reasoning item is the pair of the tool
  call, and only its readable summary is masked.
- Rows written before this existed are not rewritten.

**Retention.** The worker's reported-runs sweep also takes, 50 runs at a time, the agent runs finished more than 30 days ago
(`OUTSIDE_CONTENT_RETENTION_MS`, `apps/worker/src/agents/reported-runs/remove-outside-content.ts`) and replaces the result of
every tool that is not in `APP_OWN_TOOLS` (e-mail, web, external MCP, the box, codemode, sub-agent, map, and any new tool) with
`[conteúdo removido pelo prazo de 30 dias]`, dropping its `details` and the compaction summary of that run. Rows, tool calls,
conversation messages and usage stay. Open runs, including `awaiting_user`, are never touched. A new tool that returns only the
app's own data goes into `APP_OWN_TOOLS`. Migration `0015` adds `agent_runs.outside_content_removed_at` and narrows the
append-only trigger to allow exactly this rewrite.

Not covered: the records are not encrypted, and the deploy logs (`agent_run_logs`) keep their own 30-day rule and are not masked
here.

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
- Each person can hold at most **10** open streams (`MAX_STREAMS_PER_USER` in `apps/api/src/server/route-registrar.ts`): each one keeps a socket and a read of `agents.db` every 250 ms. The 11th answers **429** `{ "error": "Too many open streams", "limit": 10 }`; a stream that closes frees its place at once, and other people are not affected. `EventSource` does not reconnect after a 429, so the screen falls back to the run detail like any stream the browser gave up on.
- Closing the API ends open streams at once (a `preClose` hook aborts them); a client that leaves aborts its stream.

## Cancelling

A queued run is cancelled on the spot (`outcome: "cancelled"`, `maxLatencyMs: 0`). A running run lives in the worker,
another process: the API writes `cancel_requested` and the worker sees it on its cancel poll, every
`WORKER_AGENTS_CANCEL_POLL_MS` (2 s by default), independent of the lease. The response is `outcome: "requested"` with
`maxLatencyMs` equal to that value, so the client can say how long it may take. The API and the worker must run with the
same value for that number to be true (in production neither container sets it, so both use the default).

`POST /api/agent-runs/:id/cancel` follows the rule of each kind, the same as `POST /api/requests/:id/cancel`: `food-generation`
and `local-chat-turn` answer 409 (delete the food; only the desktop cancels a local turn), `transcription-format` answers 409
(cancel the transcription request) and `transcription` first settles the document and the daily reading, then leaves the queue.
Every other kind goes to the runtime. A job with a retry pending when the cancel was requested ends `cancelled`, not `queued`
(`jobs.fail` honours `cancel_requested` before scheduling the next attempt).

### The run token stops with the run (ADR 0087)

The auth refuses (401, on `/api/*` and `/mcp`) the per-run token of a run that is no longer running. It learns it two ways: the
two cancel routes name the cancelled run in the `x-braid-run-cancelled` response header, which the auth reads and strips before
answering; and the worker posts `/internal/run-tokens/revoke` after every stop (end, `awaiting_user`, retry, deferral,
shutdown, recovered lease). A run that goes back to the queue gets a working token again when it resumes. If the notice does
not arrive, the worker log says so (`Não consegui avisar o auth`) and the token expires by itself within 10 minutes. The box
checks tokens offline and keeps that window.

## The store beyond job runs (`@repo/agents/store`, migration 0001)

Flows that are not worker jobs (deploy reports, local chat, saved content, conversations, scheduled tasks) use the same
`AgentsStore`, pi-free. `agent_runs` gained `phase` (free text inside the five statuses), `conversation_id`,
`external_key` (unique per user and `kind`) and `meta` (json). The calls, all in `packages/agents/src`:

| Call | What it does |
| --- | --- |
| `recordRun` / `settleRun` | A run without a job, idempotent by `externalKey`; closing is once (a late report never revives a finished run) and refused when a job drives the run. |
| `runs.update`, `setPayload`, `setMeta`, `setPhase`, `findByExternalKey` | State of an open run; every write is a sign of life (`updated_at`). |
| `enqueueRun` (+ `externalKey`, `phase`, `meta`, `conversationId`) | Run and job together; the same `dedupeKey` or `externalKey` returns the run that exists. |
| `conversations.*`, `enqueueTurn` | Chat and local conversations; one turn is one run (`chat-turn`), `concurrency_key` is the conversation id, so its turns run one at a time. |
| `runLogs.append/read/sizes/purge` | Per-stream byte log (`agent_run_logs`, `agent_run_log_chunks`): chunks by file offset, a repeat is ignored, a gap is refused, the caps drop middle chunks and keep the first and the last. It is not the update log of the run. |
| `schedules.create/update/claimDue/startExecution/openExecution` | The schedule of an agent; `claimDue` creates the execution run and advances `next_run_at` in one transaction, with at most one open execution per agent. The next instant comes from the caller (`@repo/timeline`). |

Only one slice at a time adds an `agents.db` migration (0002 and on); name it in the PR.

## Cutover (S22b of #352/#354): `agents.db` is the only place where requests are created

State after the cutover:

- `POST /api/requests`, `/model`, `/edit`, `/voice` and `POST /api/ai/config/edit-request` create a run (or a conversation turn)
  in `agents.db` and nothing else. There is no switch: `CreateApiRuntimeOptions.requestCreation` and the legacy route factories
  (`startRequestRoute(requestOperations)` and its siblings) are gone, and `RequestOperations` no longer has `start`,
  `startEdit`, `startModel` or `startVoice`.
  Without `AGENTS_DATABASE_PATH` the creation routes answer 503 (the container always has it).
- No code path creates `tasks` rows with `actor = 'agent'` (request, step, `build_request`, chat, deploy, cron) or rows of
  the `jobs` table in `app.db` any more: chat turns, edits, voice, food generation, saved content, transcription, deploy
  reports, local chat and scheduled runs are all `agents.db` runs. `test/agent-runs/cutover-sem-linhas-antigas.test.ts` drives
  every creation route and the worker and asserts that `app.db` holds no agent task and no job; `food-generation-trigger.test.ts`
  asserts it for the food.
- Reads are `agents.db` only (`GET /api/requests`, `/:id`, `PUT :id/project`, `PUT :id/skip-review`, `POST :id/cancel`): an id
  it does not know answers 404, including the id of a request that lived in `app.db`. The legacy rows are deleted by migration 0020 of `app.db`
  (S33, see "What the legacy removal left"); the cutover itself left them untouched.
- The legacy job handlers and the `app.db` job queue (`JobsService`) are gone (S28): the API no longer runs any LLM pipeline and
  registers no job handler. A request that was still open in `app.db` when the S28 build started does not finish.
- The turn status of a queued chat is `queued` (the legacy store said `preparing`); the requests of the new path are
  `route: "steps"` (chat-turn on the routing destinations) or `model`, and their `id` is the conversation id.

### Rollback

`agents.db` is the new source of truth for everything created after the cutover. Rolling back is redeploying the previous image:
it comes up with its own creation path (legacy `app.db` rows and queue). Since S28 the previous image is the one before the
deletion of that path: the legacy rows were never touched by the cutover, so they kept working there (up to migration 0020, which deletes them: see below). What was created in `agents.db` after
the cutover stays there: a previous build that already has the dual-read of S22a (every build of the integration branch before this slice) still lists and opens those requests and
conversations; a build older than S22a does not show them, but loses nothing (the file is not rewritten). Nothing needs to be
copied or deleted, and there is no schema rollback of `agents.db`: its migration 0001 is additive. **Past migration 0020 of `app.db`
there is no way back by redeploying**: the previous image refuses a database from a newer build, and the rows 0020 deleted
are gone. The only rollback is restoring the copy of `api.sqlite` taken before the migration (see "Migration que falha na
subida" in `docs/runbook/deploy-k3s.md` and the backup the release takes first).

### Production prerequisites (ops)

1. `AGENT_FILES_DIR` in the `api` and `worker` pods: both get `/data/agent-files`, on the volume they share
   (`ops/production/apps.template.yaml`, ADR 0071). `ops/production/backup.sh` takes that folder into the encrypted package as
   `agent-files.tar`, and `restore-data.sh` puts it back on a new cluster (`docs/runbook/restaurar-backup.md`). Whoever edits
   skills and agents needs the `admin` role (#461).
2. The models of each run are the ones of the person, with their own key in the vault (`VAULT_PRIVATE_KEY` in the worker;
   see "The model" below). The worker still needs `FREE_MODEL_API_KEY` (routing and the fast database path; without it every
   turn goes to the general agent) and, for the `claude_code` provider, the `MCP_*`/`BRAID_CLAUDE_*` variables listed in
   `docs/runbook/worker.md`. Check them in the `worker-runtime` scope of 1Password before the first deploy.
3. First real run: send one chat message, one voice phrase and create one food in the app, and see them reach `completed`
   in `GET /api/requests/:id` (the e2e does this against the mocks, production providers were never exercised by the suites).

### What the legacy removal left (final state of the PR)

- S27 (Hermes) and S28 (legacy LLM pipelines, `JobsService`, the `app.db` job queue code, the dual-read fallback,
  `RequestStore`) are done; see "Hermes removal (S27)" below.
- S33 (contracts shrink and `app.db` migration 0020) is the last step: it deletes from `app.db` the agent rows of the removed
  pipelines (`tasks` with `actor = 'agent'` and what hangs from them, `task_entries`, the local chat tables) and the `jobs`
  table, and takes `actor`, the eleven agent statuses, `situation`, the agent task kinds and the `hermes` route/flag out of
  the task schemas of `packages/contracts` (`RequestKind`/`RequestStatus` stay, as the vocabulary of `/api/requests*`). It also
  removes `GET /api/tasks/:taskId/deploy*` and `PUT /api/tasks/:taskId/situation` (the clients use
  `/api/agent-runs/:runId/deploy*` and `PUT /api/requests/:id/skip-review` / `PUT /api/agent-runs/:runId/situation`).
  Human tasks and their relations survive. The deletion is permanent and the owner authorised it (development phase, no
  production data to keep): see "What changed for operators" before deploying.

## Writes to `app.db` and late workers

The fencing token protects `agents.db` only: a worker that lost its lease cannot write the log or close the job. Its
writes to `app.db` are made safe by the idempotency key, `sha256(runId:toolCallId)`, on every task and artifact the
agent creates (`created_by_run_id` is set too). A retry, a resumed run or a worker that wakes up late replays the same
tool call, hits the same key, and gets the row that already exists. The tests that prove it:
`test/agent-runs/agent-runs.test.ts` (crash after the write, late worker) and
`packages/domain/src/persistence/integration/agent-workspace.integration.test.ts`.

## The model

Every run that calls a model in someone's name (chat turn, standalone run, scheduled task, voice phrase, AI edit of an item
and of an agent file, food calculation, transcription formatting, connection guide) uses the model the person chose, with
their own provider key from the vault (spec #434). Outside a conversation it is their default model; an edit request may
carry its own choice. The worker resolves it in one place, `apps/worker/src/agents/model-choice/person-run.ts`. Without a
usable key the run fails once, with `model_key_missing`, `model_key_refused`, `model_no_credit` or `model_retired` at the start of
`run.error`; a scheduled task records the reason and does not try again. No variable of the environment
chooses a provider, a model or a key for these runs: `test/arquitetura/chaves-de-provedor.test.ts` keeps those names out of the code,
and `test/agent-runs/default-model.test.ts` runs a chat with them all set to a sentinel that never reaches the provider. `test/arquitetura/modelo-fixo.test.ts` keeps model names out
of the code.

## The `transcription` run (the request) and the `save-content` run

The request for a YouTube transcription (extension, chat, "Adicionar vídeo") is a run of kind `transcription` in `agents.db`
(S25 of #354, ADR 0029); the page saved to the daily reading (extension, WhatsApp summary) is a run of kind `save-content`.
Neither writes a task row in `app.db`; `GET /api/requests/:id` and `POST /api/requests/:id/cancel` read and cancel them as
`save_content_with_transcription` and `save_content` (route `steps`), and they are not in the request list. Without
`agents.db` the three transcription routes and the two save routes answer 503, like the deploy report.

D11, run first: the run is opened (idempotent), then the `app.db` document is written with `created_by_run_id` = the run, then
the run is settled (`save-content`) or released (`transcription`). A crash between the steps leaves an orphan run that a worker
sweeper closes (`apps/worker/src/agents/reported-runs/transcription/`: `save-content` stuck `running` 10 minutes becomes
`failed`/`interrupted`; `transcription` stuck in phase `placing` 10 minutes is cancelled). A repeated request heals it first.

`transcription`: `external_key` is `day:videoId:n` (the same video again on the same day, once the request ended, is `n+1`); the
payload is `{url}` and `meta` is `{day, videoId, readingTaskId, artifactId, progress, failureCode, noticePlaced}`. Phases:
`placing` (not claimable) then `awaiting_transcription` (queued, or running while the local transcriber holds it) then
`delivered`, or `failed`. No worker handler claims its job: the API reserves it for the transcriber (by user and phase, lease 5
minutes, 5 attempts; `leaseToken` = `jobId:fencingToken`), and the worker tick only recovers the kinds it has handlers for.
Delivering the result closes the run `succeeded` with the raw `TranscriptionResult` and enqueues the `transcription-format` run
in the same transaction. A failed delivery, a result above 2 MiB or the fifth expired lease fails the run (`error` is the closed
code) and the notice goes into the document (`noticePlaced`). The reserve of the same user writes it, and so does the worker
sweep `SweepExpiredTranscriptionLeasesUseCase` (feature `agents/reported-runs/transcription/`, same tick as the other reported-run
sweeps): with the transcriber off nobody reserves, so the sweep recovers the expired lease of any user by kind and, once the
attempts are spent, fails the run and places the notice. The placing sweep lists only the `placing` phase (`runs.listIdle`
takes `phase`), so a long list of idle runs of other phases cannot starve it. Cancel takes the job out of the queue at once;
after delivery it cancels the format run instead. See `test/agent-runs/transcription-request.test.ts`.

## The `transcription-format` run

Kind `transcription-format` (`apps/worker/src/agents/format-transcription/`, payload `{transcriptionRunId, artifactId}`;
`external_key` is the transcription run id) turns the raw result the local transcriber delivered into the document of the day's
daily reading. The delivery of the transcription (S25) enqueues it. What that delivery leaves for the handler:

- the `transcription` run in `agents.db`, `succeeded`, with `payload.url` (the video link) and `result` (the raw
  `TranscriptionResult`); the day of the daily reading is the day (São Paulo) that run was created;
- the provisional document in `app.db`, linked to the day's "Leitura diária" (the handler updates it in place; if the
  person deleted it or the reading, the handler creates them again).

The model is the requester's default, with their key (see "The model"); without a usable one the run fails with the
`model_*` error and leaves the failure notice in the document. A model failure writes the notice
("Transcrição indisponível: a formatação do resultado falhou."), sets the reading back to `todo` and fails the run with
the fixed message `A formatação da transcrição falhou` (never the provider text: `run.error` reaches clients). A comments
summary that fails only drops its section (`result.commentsSummaryFailed`). A cancelled run, a shutdown or a lost lease
write nothing to `app.db`. The document write is `created_by_run_id` + `sha256(runId:transcription-document)` when it
creates a row (slot 1 for a recreated reading) and an in-place update otherwise, so a retry or a late worker never
duplicates (`test/agent-runs/format-transcription.test.ts`).

## The `agent-file-edit` run

Kind `agent-file-edit` (`apps/worker/src/agents/agent-file-edit/`, payload `{path, request}`) is the owner asking, from the app,
for a change to a skill or agent file under `AGENT_FILES_DIR` (ADR 0005, decision 6). It replaces the old flow (an external agent editing the folder) of
`POST /api/ai/config/edit-request`, which enqueues it (S21, see "Standalone request runs" below). The worker runs the general model
with the `agent-files` capability (`list_agent_files`, `read_agent_file`, `edit_agent_file`): the prompt tells it to read the
file and the ones that depend on it, evaluate the impact first, and not edit (explaining the risk) when the change would
compromise the flow of the requests.

- The worker reads `AGENT_FILES_DIR` at each run (the same variable the API reads; declared in `turbo.json` and `.env.example`;
  in production the folder comes from the manifest). Without the folder, or when the run's user does not have the `admin` role
  (the worker asks the auth, `createAdminCheck`), the run fails without retries and nothing is written.
- Confinement is in `@repo/agent-files`: only the `SKILL.md` / `hermes/agents/*.md` files (`hermes/` is the historical name of the folder inside `AGENT_FILES_DIR`, kept because artifacts store those paths) the folder tracks can be read or
  written; `..`, absolute paths, backslashes, NUL, symlinked files or folders and a `.backups` link are refused. The tool edits
  only the run's `path`, never creates a file and refuses a text that loses the `---` header.
- Every write keeps the previous text in `.backups/<path>/` first (retention 50, same as the API). The API also scans the
  folder and does not store a backup twice when the worker already did. The `skill`/`agent` artifact follows the file through
  the API's reconciler (hash updated within the poll of about 2 s); the run only records `entity.touched` for it.
- Updates: `progress` ("Avaliando o impacto da mudanca"), `entity.touched` (the artifact, `update`) only when the file changed,
  `usage` for catalog providers. `result` is `{outcome: "edited" | "declined", path, text}`; `text` is the model's answer.
- A retry resumes the transcript; the file hash before the first attempt is kept in `meta.agentFile`, so a retry, a late worker
  or a model that repeats the same edit never writes twice or duplicates the backup or the update
  (`test/agent-runs/agent-file-edit.test.ts`).

## Standalone request runs (S21, the only path since the S22b cutover)

`POST /api/requests/edit`, `POST /api/requests/voice` and `POST /api/ai/config/edit-request` are the routes in
`apps/api/src/features/{start-edit-request,start-voice-request,request-agent-file-edit}/*.route.ts` (use
case `StartStandaloneRequests`, `api-core/requests/start-standalone-requests.ts`, over `StandaloneRunClient`,
`api-core/agent-runs/standalone-run-client.ts`, implemented by `AgentsStoreRuntimeClient`). The OpenAPI document keeps the same
paths, methods and bodies. Without `agentsDatabasePath` they answer 503.

| Route | Run | Response | Identity |
| --- | --- | --- | --- |
| `POST /api/requests/voice` | `voice` `{ transcript }` | 202 `{ requestId }` (the run id) | `clientMessageId` is the `dedupe_key`: the same one returns the same request; none, a new run each time |
| `POST /api/requests/edit` | `entity-edit` `{ text, entityType, entityId, model? }`; `agent-file-edit` `{ path, request }` for the owner's skill and agent artifacts | 202 `{ requestId }` | none (the legacy route had none): each call is a new run |
| `POST /api/ai/config/edit-request` | `agent-file-edit` `{ path, request }` | 202 with the whole request (`RequestDto`, as before) | `clientMessageId` (required) is the `dedupe_key` |

- Runs of these kinds have no conversation and no `concurrency_key`: two open ones run in parallel (the legacy routes had no
  "one open request" rule either). `GET /api/requests/:id` and the list show them (`agent-file-edit` joined `voice`,
  `entity-edit` and `food-generation` in `REQUEST_RUN_KINDS`: kind `request`, route `steps`; the final text is the model's answer).
- What the legacy routes checked on entry stays on entry: the body `userId` is the caller (403), the `admin` role for the skill and agent
  targets and for `edit-request` (403 before any read), `model` against the provider keys and the
  list (400), `edit-request` path not in the folder (404) or refused by the service (400). What the legacy worker decided later
  stays with the worker: an entity that does not exist, is another user's or is a pending food still answers 202 and the request
  ends `failed` with `invalid_input` / `conflict`. A `skill_artifact` / `agent_artifact` whose artifact is not the caller's, has
  another type, is `missing` or points to a file that left the folder is enqueued as an `entity-edit`, which ends `failed` with
  `invalid_input` (the same outcome as before). For a task target the run carries the task's project, so the request shows it.
- Behaviour changes to tell the clients: `POST /api/ai/config/edit-request` no longer answers 404 when the old `AI_AUTOMATION`
  was off (the variable is gone; web maps a 404 to `AgentFileNotFoundError`, "file not found"). The `model` of an
  `edit-request` / skill edit is not used (the worker uses its own configured model, as for the other file edits). A
  `claude_code` choice is dropped from an `entity-edit` (it only converses, ADR 0037).
- PRODUCTION: the `api` and `worker` pods get `AGENT_FILES_DIR=/data/agent-files`, on the volume they share
  ([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)). The folder starts empty (the owner puts the skill and agent files
  there) and `backup.sh` takes it into the encrypted package (`agent-files.tar`). See "Production prerequisites" in "Cutover (S22b)".

### Food generation trigger

Every food born `pending` opens ONE `food-generation` run `{ artifactId, expectedRevision, name, description }` in `agents.db`
(`dedupeKey = artifactId`, so a retry, a replay or a sweep returns the same run) AFTER the `app.db` commit that wrote it (S14b).
The legacy build request and `app.db` job are no longer created.

- Where: `insertArtifact` (`packages/domain`, reached by `SqliteArtifactRepository.save`, the task and recurrence repositories and
  `SqliteEntityBatchWriter`) calls `scheduleFoodGeneration(tx, artifact)`, which registers a `tx.afterCommit` callback
  (`packages/sqlite`: runs after COMMIT, with the writer already free). The callback re-reads the committed row (revision, project
  and description are the stored ones, so a food that inherits the task project is not skipped for a revision mismatch) and calls the
  `FoodGenerationRunsPort` registered for that database with `useFoodGenerationRuns(db, port)`. A replayed batch / idempotent save
  schedules it again for the stored foods, so a crash between the commit and the enqueue is also repaired by the retry.
- Who registers: the API in `composition-root.ts` (`createFoodGenerationRuns(agents)`; without `agents.db`, only tests, the port
  throws and the failure is logged) and the worker in `createAgentsContext` (covers `apply_changes`, `voice.ts`, `entity-edit.ts`,
  the S11 write destination). The adapter and the shared enqueue are `createFoodGenerationRuns` / `startFoodGenerationRun` in
  `@repo/agents/store` (`packages/agents/src/food-generation-run.ts`). A database with no registered port writes normally (the sweep
  covers it): a new construction site on a registered `SqliteDatabase` is covered without changes, a wrapper/proxy of the database is not.
- Failing to enqueue never fails the write: the error goes to the registered reporter (the worker logger / `console.warn`).
- Sweep: the worker feature `agents/reported-runs/food/` (`SweepPendingFoodsUseCase`, runs at start and every
  `reportedRunsSweepMs`, default 1 min) pages through the pending foods of `app.db` that are older than 60 s
  (`PENDING_FOOD_GRACE_MS`, so the direct enqueue wins), at most 5000 per tick, and calls the same idempotent port for each. A pending
  food whose run is already `failed` or `cancelled` gets that run back (same `dedupeKey`) and the sweep closes the food as `failed`
  (`finishFoodGeneration` with `failedFoodData`), because a `pending` food cannot be edited and the dedupe key would never open a
  second run. This is the design for a failed generation: the run ends terminal, the food ends `failed`, and the person edits the
  food to try again. A run that ends `failed` with the food still `pending` (the job went past its interruption limit, or the write
  of the end failed) is repaired by this sweep within one `reportedRunsSweepMs`.
- D11 asks for run -> artifact -> settle; for food the run is opened after the commit because the handler ends `skipped` (final)
  when the artifact is not committed yet.
- `POST /api/requests/:id/cancel` of a `food-generation` run is 409 `Delete the food artifact to stop its generation`, queued or
  running, and the run does not get a cancel request (a cancelled queued run would never reach the worker and would leave the
  food `pending`). `POST /api/agent-runs/:id/cancel` answers the same 409.
- The legacy consumer of the `app.db` food job (`GenerateFoodUseCase`, `OpenRouterFoodParsingGateway`) is gone (S28), and
  `finishFoodGeneration` no longer closes a legacy `build_request`: it only writes the nutrients.

Tests: `test/agent-runs/food-generation-trigger.test.ts` (API routes, `apply_changes`, voice meal, crash window with the sweep, no
legacy rows), `packages/domain/src/persistence/integration/food-generation-runs.integration.test.ts`,
`apps/worker/src/agents/reported-runs/food/sweep-pending-foods.integration.test.ts`, `packages/agents/src/food-generation-run.integration.test.ts`,
and `test/agent-runs/requests-standalone-create.test.ts` (read model `route: food`, the 409 cancel).

## Through the proxies

What was observed (2026-12-11), and what was not. Hops exercised with `curl -N` against a run held open, in this order:
real API, then a scratch Next dev server (`next dev --webpack`, only the `/api/:path*` rewrite of `apps/web/next.config.ts`,
without `apps/web/src/proxy.ts`), then a scratch plain-HTTP Caddy with the same `reverse_proxy` directive the worktree
aliases use. At each of those hops the frames arrived as written (10 s apart), `: keep-alive` arrived every 15 s, and
with `Accept-Encoding: gzip` the response carried no `Content-Encoding` (it is `Cache-Control: no-cache, no-transform`).

Then, in the browser (#353): `test/e2e/agent-runs.e2e.spec.ts` opens the run screen with Playwright, so a real
`EventSource` goes same-origin through `apps/web/src/proxy.ts` (cookie to `Authorization`), the Next `/api/:path*` rewrite
(`next dev`), the auth gateway and the API, none of them scratch. The stream answers 200 `text/event-stream` with no
`Content-Encoding`; an update written to `agents.db` while the screen is open shows up without a reload (a hop that held
the body would fail there); after a reload the screen pages the log from `seq` 0 and reopens the stream at
`?after=<cursor>` with each text shown exactly once; the screen closes the stream itself on `run.finished`, so the
204 reconnect never happens in the normal path (a closed stream that is not final is reopened from the last cursor, and a
stream the browser gave up on is checked against the run detail first, which also renews an expired session, something
`EventSource` cannot do). The e2e drives the run through the `agents.db` store (no worker, no model).
Still not exercised there: `next start` (production build, where Next compresses by default: the API's
`Cache-Control: no-transform` is what is meant to keep the stream out of it) and the real alias below.

Not exercised by `curl`: the auth gateway and the real alias `https://<worktree>.braid.local:8443` in the curl path. They need a
login, and the seeded admin password (`ADMIN_PASSWORD`) lives in 1Password, not in `.env.local`. The gateway hop is
covered by `apps/auth/src/server/proxy.routes.test.ts` (the first frame arrives before the upstream ends, a client
that leaves aborts the upstream, closing the server with an open stream returns at once). To repeat the check by hand:
log in at `http://localhost:<AUTH_PORT>/auth/login`, then `curl -N -H "Authorization: Bearer <token>"
https://<worktree>.braid.local:8443/api/agent-runs/<runId>/stream` and watch the frames arrive one by one.

Expectations for production that were **not** verified (run the same `curl -N` once at the first rollout):

- Traefik: the manifests in this repo configure no `Buffering` middleware and no response timeout, so nothing in them
  should hold the stream.
- Cloudflare: a response with no data for about 100 s is closed with a 524 on the standard plans; the 15 s keep-alive is
  meant to stay well inside that. If a stream ever arrives all at once, look for a Cloudflare rule that compresses or
  rewrites it.
- The browser authenticates through the cookie that `apps/web/src/proxy.ts` turns into `Authorization: Bearer`, so a
  same-origin `EventSource` works (verified in the e2e above); it cannot set headers, which is why the cursor also
  exists as `?after=`.

## The web screens

The assistant and the agent runs live in `apps/web` (spec #346, mockup `agent-runs-chat-history-mockup.html`):

| Route | Screen | Where |
| --- | --- | --- |
| `/{userId}/assistente` | the conversation with the assistant: one turn is one agent run, answers arrive live over SSE, tools used and the project link sit in the turn's "Processo" tab, "Nova conversa" starts over | `components/assistant/`, `lib/assistant/thread-store.ts` |
| `/{userId}/execucoes` | the threads (ADR 0045): four groups, Aguardando revisão (every thread starts there), Reservadas, Rotinas and Finalizadas (collapsed); each row has two lines, the title with the status of the last run on the right, then the project and the date. Swiping a row changes its situation (right finishes, left reserves; a routine does not swipe). The header has "Nova tarefa agendada" and "Nova conversa"; search and project filter are in the filter drawer. The link to it is the robot icon at the top-left of the chat header (the bottom bar has three tabs and the assistant button) | `components/threads/ThreadsScreen.tsx`, `lib/threads/thread-groups.ts` |
| `/{userId}/execucoes/threads/{threadId}` | the thread: the borderless situation selector (a fixed mark on a routine), the arrow that opens the conversation, the facts and the runs, each with its own status, linking to the run; a scheduled thread has "Editar rotina" in the menu and "Cancelar rotina" (the only way to end a routine) | `components/threads/ThreadDetailScreen.tsx` |
| `/{userId}/execucoes/threads/{threadId}/conversa[#exec-{runId}]` | read-only conversation of a thread that is not a chat (routine, local session, loose request, deploy): one block per run, oldest first, each with that run's Conversa (read from `GET /api/agent-runs/{id}/updates`, no stream, no reply field); the ten newest blocks first, "Mostrar anteriores" for more, always up to the anchored run; a chat thread goes to the chat instead | `components/threads/ThreadConversationScreen.tsx`, `lib/threads/thread-conversation.ts` |
| `/{userId}/execucoes/{runId}` | the run detail: conversation, "Processo" (steps, routing decisions, voice parsing, tools, cost) and a body chosen by run `kind` (`RunKindBody`) | `components/agent-runs/AgentRunDetailScreen.tsx`, `RunKindBody.tsx` |
| `/{userId}/execucoes/agendadas` (+ `nova`, `{id}`, `{id}/editar`) | scheduled-task screens of the old task detail, re-hosted (`nova`, `{id}` with "Executar agora", `{id}/editar`); the list route redirects to `/execucoes` because a scheduled task is a thread (same id) and create/edit land on `/execucoes/threads/{id}`; each scheduled execution links to `/execucoes/{runId}` | `components/agent-runs/scheduled/` |

Screens re-hosted by run `kind`: `deploy` (the pipeline snapshot and step logs, reusing `components/deploy-detail/`),
`scheduled-run` (the scheduled task link and the attempt), `transcription` and `save-content` (URL, state of the phase,
the "Esperando o transcritor" wait), `local-chat-turn` (read-only record). Unknown kinds open without a body of their own.

The client is `apps/web/src/lib/api/agent-runs.ts`; the stream is the only route not called through `authedFetch`
(`agentRunStreamUrl`). The detail reads the run, then pages `/updates` from 0 until the page is short, rebuilds the
conversation (`lib/agent-runs/timeline.ts`, a pure reducer that ignores any `seq` at or below the cursor, so the page and
the stream may overlap) and, if the run is not final, opens `EventSource` at `?after=<cursor>`. The text deltas (`text`)
are a draft that the assistant `message` of the turn replaces. Cancelling shows "requested" with `maxLatencyMs` when the
run lives in the worker, and the final state arrives by the stream.

### Update vocabulary the web reads

The vocabulary is the one in `packages/contracts/src/agent-runs/updates.ts` (`parseAgentRunUpdateData`); the reducer
reads it loosely (an unknown type or a field out of shape is ignored, never an error), and `timeline.test.ts` checks the
shapes against the contract. It shows `title`, `progress`, `step.started`/`step.finished`, `entity.touched`,
`routing.decision`, `voice.parsed`, `usage` and `answered.by` besides the conversation and the tools. The run kinds are
the ones of `kinds.ts`; kinds the web has no body for open with the generic one.

### What the web asked of the backend (all served, one thing open)

1. `AgentRunDto` and `AgentRunDetailDto` carry `phase`, `conversationId` and `meta` (see above). The web reads `meta.title` and
   `meta.situation` first; the first line of `prompt` and the `localStorage` situation (`lib/agent-runs/run-situation.ts`) are only
   fallbacks.
2. `PUT /api/agent-runs/{runId}/situation` is the write of the situation selector of the run detail (`setAgentRunSituation` in
   `lib/api/agent-runs.ts`, optimistic with a revert on failure; spec 364, #372). The selector is the `TaskChoice` of the task
   status, with **Para revisar** (`to_review`: the thread goes to Aguardando revisão), **Reservadas** (`bookmarked`: Reservados)
   and **Revisadas** (`reviewed`: the thread goes to Finalizadas; a scheduled thread answers 409), names and order in
   `lib/agent-runs/run-situation-options.ts`. It reads `meta.situation`, so a `finished` (or `routines`) thread shows as
   Revisadas, and picking Revisadas on it writes nothing (the client sends nothing when the value is the one already shown).
   Which run takes the decision: any run that is not `queued`/`running` (the ones the worker still drives answer 409 and show no
   selector), so a run waiting for the answer (`awaiting_user`) takes it, because the decision is the thread's (ADR 0046);
   the automatic records (`save-content`, `local-chat-turn`) have no selector. The Android detail does the same
   (`AgentRunDetailViewModel.chooseSituation`, always with `acceptStatus=awaiting_user` so the answer keeps the status).
3. `conversationId` is accepted by `POST /api/agent-runs` (see "Conversations"). **Still open:** the assistant screen does not
   create conversations: a thread is a client-side list of run ids (`braid.assistant-thread.v1`, at most 40 turns) and each turn
   is independent. Moving the assistant to `chat-turn` runs with a conversation is an owner decision.
4. `GET /api/agent-runs/{id}/deploy` and `.../deploy/steps/{stepId}/log` serve the `deploy` run (S23).
5. `GET /api/requests/scheduled` and the rest of `/api/requests/scheduled*` serve the scheduled tasks (S26).
6. The run `kind`s (`deploy`, `scheduled-run`, `transcription`, `save-content`, `local-chat-turn`, and the standalone request
   kinds) are in the list and have a body in the detail screen where one exists. Counts of what each kind produced were not
   added to the list DTO.

Not done: voice input in the assistant composer (it takes text only).

## Hermes removal (S27)

The external Hermes agent is gone from the repository: the API client, the turn worker, `POST /api/requests/hermes`
(now the generic 404), the `HERMES_*` and `AI_AUTOMATION` variables, `infra/docker-compose.hermes.yml`, `ops/hermes/**`,
`ops/production/hermes*`, `ops/production/sync-hermes-skills.sh`, `ops/local/hermes-api-tunnel.service`, `scripts/hermes/**`,
the `hermes:*` root scripts, the `hermes-runtime` 1Password scope and the Hermes runbooks. The skills it carried
(`ops/hermes/skills/**`, `ops/hermes/cron/**`, the per-request MCP plugin) are in the git history before this change.

What changes on a machine, once:

1. **1Password Environment / `.env.local`**: delete `AI_AUTOMATION`, `HERMES_URL`, `HERMES_API_KEY`, `HERMES_TARGET`, `HERMES_MCP_URL`.
   The API ignores them if they stay (nothing reads them), but `pnpm secrets:check` no longer lists them.
2. **Development computer**: `docker rm -f braid-hermes` (and `docker volume rm` of its data if it is not wanted),
   `systemctl --user disable --now hermes-api-tunnel.service` and remove `~/.config/systemd/user/hermes-api-tunnel.service`
   if `hermes:producao:setup` ever installed it, and `sudo ufw delete` the rule `Hermes -> MCP das worktrees`
   (`sudo ufw status numbered`).
3. **Production VPS** (NOT done by the deploy; it destroys the Hermes memory and automations, so it is a deliberate step):
   `sudo systemctl disable --now hermes-update.timer`; `kubectl -n braid delete deployment/hermes service/hermes`
   (and `secret/hermes-env`, `pvc/hermes-data` only when the data is not wanted any more: irreversible);
   remove `/opt/braid/bin/hermes-update.sh`, `/etc/systemd/system/hermes-update.{service,timer}`, `/opt/braid/k8s/hermes.yaml` and
   the user units `hermes-api-forward.service` / `hermes-dashboard-forward.service`.
4. **NetworkPolicy of the MCP**: in that release it was `mcp-from-api-only` (today it is `rede-mcp`, in the [network map](../rede-do-cluster.md)). `deploy-release.sh` runs
   `kubectl -n braid delete networkpolicy mcp-from-hermes-only --ignore-not-found` right after `kubectl apply`, so the old object
   (which also admitted the `hermes` pod) does not stay in the cluster. The rename is on purpose: keeping the old name would
   have left a policy named after a pod that no longer exists.
5. `ops/production/deploy-release.sh` no longer copies skills to the Hermes volume (the `sync-hermes-skills.sh` step is gone).

Things that keep the word on purpose (a rename would break stored data or a contract): the `hermes/` folder inside
`AGENT_FILES_DIR` (artifact `data.path` values start with `hermes/`), `route: "hermes"` / `hermes: true` of the legacy rows and the
contracts (taken out of `packages/contracts` by S33), and the SSH alias default `hermes-server` of `scripts/pipeline/vps-bootstrap.sh` (the name of the VPS in
the owner's `~/.ssh/config`).

## What changed for operators

The whole of spec #346 in one place, for whoever deploys this PR. Each item points to the section that has the detail; nothing is
repeated here.

**Before the first deploy**

1. The owner's account with the `admin` role, the skill and agent files in `/data/agent-files` (the folder both pods get as
   `AGENT_FILES_DIR`); `ops/production/backup.sh` takes the folder into the backup by itself. See "Production
   prerequisites (ops)" under "Cutover (S22b)".
2. The worker needs `VAULT_PRIVATE_KEY` (each person's model key), `FREE_MODEL_API_KEY` (and `FREE_MODEL`) and, for the
   `claude_code` provider, the `MCP_*` and `BRAID_CLAUDE_*` variables. The full list, with who reads each one, is in `docs/runbook/worker.md` ("Settings"). They come from the
   `worker-runtime` scope of 1Password.
3. The deploy user needs permission to `kubectl delete networkpolicy` in the `braid` namespace: `deploy-release.sh` deletes the
   old `mcp-from-hermes-only` right after `kubectl apply` (the policy is now `mcp-from-api-only`). Without it the old policy
   stays in the cluster and the rollout goes on. See "Hermes removal (S27)", item 4.
4. Take and keep a fresh backup of `api.sqlite` and `agents.sqlite` (the release does it). **Migration 0020 of `app.db` (S33)
   permanently deletes the legacy agent rows and the `jobs` table**, and the previous image refuses the migrated database: the
   backup is the only way back. Requests and conversations that lived in `app.db` answer 404 afterwards; a request that was
   still open does not finish.

**After the deploy, once**

5. Tear down Hermes by hand: the manual commands of "Hermes removal (S27)" (the Deployment, Service, Secret, PVC and systemd units
   on the VPS; the container, the tunnel and the firewall rule on the development computer). The deploy does not do it, because
   it destroys the agent memory.
6. Remove from 1Password and `.env.local` the variables nothing reads any more: `AI_AUTOMATION`, `HERMES_URL`, `HERMES_API_KEY`,
   `HERMES_TARGET`, `HERMES_MCP_URL`, `AI_JOBS_*`, `OPENROUTER_MODEL` and `OPENROUTER_PROCESS_*`. The API ignores them if they
   stay.
7. Send one chat message, one voice phrase and create one food, and see them reach `completed` in `GET /api/requests/:id`
   (production providers were never exercised by the suites). Run the `curl -N` check of "Through the proxies" once.

**What behaves differently**

- Cancelling a running execution is asynchronous (2 s by default, `WORKER_AGENTS_CANCEL_POLL_MS`); cancelling a food generation is
  refused with 409; a deploy run cannot be cancelled; a local chat is cancelled on the desktop only.
- Scheduled tasks are threads under Executions (`/execucoes/threads/{id}`, created at `/execucoes/agendadas/nova`), run in the worker and retry up to 4 times in all.
- The container has two Node processes: the memory limit is 1280Mi, and a dead worker restarts the whole pod (`docs/runbook/worker.md`).
- Tasks in `app.db` are human tasks only (after migration 0020): the agent work is read in Executions and in conversations.
