# The worker and the two pods (API and worker)

The API and the worker are two Node processes, `apps/api` and `apps/worker`, each in its own Deployment and pod, from the same image
([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md); the two databases are [ADR 0039](../adr/0039-dois-bancos-e-dois-processos.md)).
The worker is organised by context:

- `agents`: AI flows over `packages/agents` and `agents.db`. The job loop (`agent-jobs`) runs the handler of each job kind,
  and each AI flow registers its handler there, one folder per feature of `src/agents/` (`chat-turn`, `entity-edit`, `voice`,
  `food-generation`, `agent-file-edit`, `format-transcription`, `general-agent`, `scheduled-tasks`, ...). The routing,
  the destinations and the model turn of the chat are in `src/agents/chat-turn/` (its `README.md`).
  Besides the handlers it runs the sweeps of the runs that no job drives. The `reported-runs` feature has the deploy run of the
  local pipeline (ADR 0031: a `running` run with no report for 10 minutes becomes `failed` with phase `interrupted`, and the log
  text of runs finished 30 days ago is removed) and, as sibling features, the local chat turn (ADR 0032: an open
  `local-chat-turn` run with no report for 5 minutes is closed `failed`, phase `interrupted`), the saved content and the
  transcription request in phase `placing`, and the pending foods (the `food-generation` run of a food the direct enqueue missed).
  Every `reported-runs` sweep runs at the start and then every `WORKER_DEPLOY_SWEEP_MS`. The scheduled tasks (ADR 0036) live in
  `src/agents/scheduled-tasks/` (see below). `abandoned-generations` (ADR 0107) deletes, at the start and every minute, the calls to a
  computer model that a crashed worker left behind.
- `domain`: deterministic product jobs over `packages/domain` and `app.db`. Two today, both about the vault: `vault-key-check`
  ([ADR 0066](../adr/0066-vault-com-par-de-chaves.md)): every second it takes the vault keys waiting for a check (the queue is
  the `vault_keys` table itself, not `agents.db`), opens each with `VAULT_PRIVATE_KEY` and calls its service. No answer is retried
  a few times and then given up. Without `VAULT_PRIVATE_KEY` the worker starts, warns, and the keys stay waiting. (The deploy and
  local chat sweeps live in `agents/reported-runs` since those flows became runs of `agents.db`,
  [ADR 0039](../adr/0039-dois-bancos-e-dois-processos.md), item 6.) The other is `vault-reseal`, the swap of the key pair:
  with two versions in `VAULT_PRIVATE_KEY` (`current,previous`) it seals the rows of the previous one again for the current
  one (public key derived from the private one), at start-up and every minute, writing a row only if it did not change since it
  was read. It logs counts and versions only: how many rows still use the previous version, when it can leave, and rows of a
  version the worker does not have. The order of a swap is in [the 1Password runbook](./onepassword.md#trocar-o-par-do-vault).

**Model providers (spec #434).** At start-up the `agents` context (`src/agents/provider-catalog/`) writes a snapshot of the
installed pi's single-key providers (id, name, chat models, effort levels) to `provider_catalog` in `agents.db`. The API never
loads pi: `GET /api/ai/providers` reads that row and answers `published: false` before the first one. A failure to publish is
logged and keeps the previous snapshot. The vault accepts each provider id as a key name, next to the service names. A service
name is checked by its fixed HTTP call; a provider id is checked through pi with a 16-token completion on its cheapest paid
model (`checkProviderKey` in `@repo/agents`), with an explicit key and an auth context that reads no environment or files.
`main.ts` hands that check to the `domain` context. Which providers are left out is `NOT_OFFERED` in
`packages/agents/src/offered-providers.ts`; a pi upgrade that changes the list fails `offered-providers.test.ts`.

**Custom APIs ([ADR 0098](../adr/0098-apis-personalizadas-de-modelos-cadastradas-pela-pessoa.md)).** A person can register a model
service outside that list (`custom_providers` in `app.db`, `/api/ai/custom-providers`). The snapshot in `agents.db` does not have
it: the API and the worker add the person's own ones when they read the catalog (`personCatalog`). The worker builds the pi
provider from the row of the run's user (`custom-provider-pi.ts`) and every request goes through `createPublicFetch`: HTTPS on 443,
a public address resolved and pinned per connection, no redirects. The key is the vault row whose name is the registration's id, and
the check uses the first model. A definite answer that pi cannot use (a 404, a 400, a page instead of a model reply) is `unusable`:
no retry, and saving the registration again puts the key back in the queue. An address of the internal network, `http` or another
port never works, also on a developer's machine.

The two apps never import each other. What both need lives in packages: `@repo/runtime` (logger, root `.env`
loading, the sweeper clock), `@repo/domain` (`appDatabasePath`, the deploy snapshot rules) and `@repo/agents`.

## The person's keys inside a run

`src/agents/run-keys/` is the only door to the keys of the person who owns a run (spec #435, ADR 0066). One per run, built from
`run.userId`: a key is read from the vault and opened only when something asks for it, lives in memory until the run ends and
enters the mask, which replaces it with `[chave oculta]` in the run updates (also when the stream splits it), the transcript, the
result, the error, the tool calls and results, and every `Logger` line. The key goes only to the HTTP client of the service.

Three uses: the Gmail tools of a chat turn and the Connections requests use the person's Composio key (without one they say
Composio is not set up for that person; no other key is used), and the external MCPs of the general agent use the person's `exa`,
`firecrawl`, `github` and `ai-memory` keys (see "The general agent, with roles"). A scheduled run mounts only the MCPs that
write with a Vault key (today `github`, see "Scheduled tasks").

A key sealed with a version of the pair the worker does not have fails the run with its own error, naming the version, and the
key is not marked: it is not treated as a missing key.

A 401 of the service marks the key in use as `rejected` (never a key saved after the run read it) and fails the run, without a new
attempt, saying to save another one in the Vault; later runs fail the same way instead of falling back to the environment. Any
other failure (403, 429, 5xx, network) leaves the key as it is.

## Connections (Composio)

The API never opens the vault, so every Composio call behind `/api/ai/connections*` runs here (#476). The API writes a request in
`agents.db` (`composio_requests`: the person and the operation, never a key in the clear), `src/agents/connections/` answers it with
that person's key and the API reads the answer and deletes the row; rows the API never read leave after five minutes. These requests are
not runs: opening Connections creates no run and no thread. They have their own slots, so a long chat turn does not hold them. The
catalog cache is per person. The shared guide of a service (`toolkit-guide`) is written with the key of whoever opened it, and is
only shown to a person whose own project has the service.

A service without a login in Composio (Exa, Firecrawl) is connected with its own API key, typed in the app. The API seals it with the
public key of the Vault, bound to `composio-connection:<toolkit>`, before the request exists; the worker opens it with
`VAULT_PRIVATE_KEY`, sends it to Composio, which is the only one that keeps it, and hides it from the logs. It is not a Vault key: the
search MCPs of the agents still use the `exa` and `firecrawl` keys saved in Provedores. Without `VAULT_PUBLIC_KEY` the API answers
503, and data Composio refuses comes back as 422.

Each person uses a key of their own Composio project. Accounts connected in the old installation project (the former
`COMPOSIO_API_KEY`) do not carry over: each person saves a Composio key in the Vault and connects the accounts again. Deleting the
old accounts, and the old project key in 1Password and in the production secrets, is the owner's step.

### A conversation with Gmail

`/email` (or `/gmail`) turns Gmail on for the conversation (`agent_conversations.meta.gmailEnabled`), and nothing turns it off:
what was read stays in the history. From that turn on the conversation has no web, in the general agent and in model mode: no page
reading, no web search, no sub-agent and no role, whatever the router answers. The agent says it does not open pages there and
suggests a new conversation. A Claude Code turn in it fails without running, because Claude Code brings its own web and shell
(ADR 0049). To use the web again, the person starts a new conversation.

## The pods: startup, health and shutdown

`ops/production/apps.template.yaml`, Deployments `api` and `worker`: the same image (`apps/api/Dockerfile`), both with the volume
of the databases at `/data` (`ReadWriteOnce` is per node, and k3s has one). Both are `Recreate`.

1. **`migrate`** (`initContainer` of the `api` pod, `node scripts/db/migrate.cjs`): the **only** place that migrates. It applies the
   migrations of `app.db` (the old `api.sqlite`) and then of `agents.db`. If it fails the API does not start: the pod stays in
   `Init:CrashLoopBackOff` and Kubernetes repeats the step. `pnpm db:migrate` runs the same script. It has no secrets. A restart
   of the `api` pod runs it again; with the same image it changes nothing.
2. **`api`** (the `CMD` of the image: `node apps/api/dist/main.js`, no secret) in the `api` pod and **`worker`**
   (`node apps/worker/dist/main.js`, with the Secret `worker-secrets`, mandatory) in the `worker` pod. Both only open the files,
   already migrated, and refuse a file that does not exist, has a pending migration or comes from a newer build. Neither migrates,
   so there is no startup race.

**The order of a release** (`ops/production/deploy-release.sh`): the worker is scaled to zero and the deploy waits for its pod to
leave; then it applies the manifests and waits for the API (and its `migrate`); only then it scales the worker to one and waits for
it. Every release therefore restarts the worker (the run in progress goes back to the queue). So no worker, old or new, runs against the databases while they are migrated. The manifest says `replicas: 0` for the worker on
purpose: **apply `apps.yaml` only through the deploy.** A manual `kubectl apply` leaves the worker stopped; turn it on with
`kubectl -n braid scale deployment/worker --replicas=1`, only after `rollout status deployment/api` passes (otherwise it starts while the migrations are still retrying). A release that fails after stopping the worker leaves it stopped until the
next release or that command.

**Each pod restarts on its own.** A worker that crashes is restarted alone and the API goes on answering, and the other way round.
`kubectl -n braid get pod -l app=worker` shows the worker and `kubectl -n braid describe pod -l app=worker` its state and restarts.
The Service `api` has no `publishNotReadyAddresses`: it points only at the API pod.

**Health.** The API has a TCP probe on port 3001. The worker listens on no port: after each completed round of the job loop it
rewrites the file named by `WORKER_ALIVE_FILE` (`/tmp/worker-alive`), and the probes of its container fail when the file is more
than a minute old. So a loop that stops (the process still up, the database locked for good) restarts the worker, not only a dead
process. A round only claims the jobs and lets them run, so a long job does not age the file.

**Shutdown.** Kubernetes sends `SIGTERM` to the process of the pod; it handles it itself.
The worker puts the job in progress back in the queue (see "Attempts and interruptions"). Whoever is still up after 30 seconds
(`terminationGracePeriodSeconds`) gets `SIGKILL`, and the job comes back when its lease expires.

**Logs and commands**: `kubectl -n braid logs deploy/worker`; for the API, name the container (`-c api` or `-c migrate`):
`kubectl -n braid logs deploy/api -c api`. To restart one of the two: `kubectl -n braid rollout restart deployment/worker` (or
`deployment/api`, which runs `migrate` again).

## Settings

All optional (`apps/worker/src/config/env.ts`; an invalid value stops the boot).

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_DATABASE_PATH` | `.data/api.sqlite` | `app.db`, the same value the API reads. |
| `AGENTS_DATABASE_PATH` | `.data/agents.sqlite` | `agents.db`. |
| `WORKER_AGENTS_POLL_MS` | 500 | How often the job loop looks at `agent_jobs`. |
| `WORKER_AGENTS_CONCURRENCY` | 4 | Jobs running at once. |
| `WORKER_AGENTS_LEASE_MS` | 60000 | Lease of each claimed job; the heartbeat that renews it runs every third of it. |
| `WORKER_AGENTS_CANCEL_POLL_MS` | 2000 | How often the worker looks at the cancel requests of the jobs it runs. The API reads the same value. |
| `WORKER_ALIVE_FILE` | none | The sign of life of the job loop: the file each completed round rewrites, read by the probes of the `worker` container. Without it nothing is written (`pnpm dev`). |
| `AUTH_INTERNAL_URL` | none | The internal port of the auth, where `agents/run-token` asks for the per-run token the auth signs ([ADR 0061](../adr/0061-token-por-execucao-assinado-pelo-auth.md)). In `pnpm dev` it comes from `AUTH_INTERNAL_PORT` (each worktree has its own, range 3700-3799). With it the app tools and the box of the `coder` ([agent-box](agent-box.md#credential)) use that token. In production the manifest points it at `http://auth-internal.braid.svc.cluster.local:3700` ([ADR 0069](../adr/0069-identidade-do-worker-em-producao.md)). |
| `AUTH_SERVICE_URL` | `http://127.0.0.1:3002` | Only with `AUTH_INTERNAL_URL`: the internal address of the auth, through which the worker calls the MCP of the app (`<url>/mcp`). In production `http://auth.braid.svc.cluster.local:3002`. |
| `AUTH_CREDENTIAL_FILE` | none | Only with `AUTH_INTERNAL_URL`, in production: the mounted file of the worker's Kubernetes service-account credential (`/var/run/braid/auth/token`). The worker reads it on every request, so kubelet rotation needs no restart. Without it (development), the auth internal port accepts the local caller. Never printed. |
| `AGENT_LOCAL_BOX_URL` | none | The box on the owner's computer (local mode), no path. Without it, the `coder` uses the computer of the person, which the worker asks the auth to wake (`AUTH_INTERNAL_URL`), and the address is the one the auth answers. In `pnpm dev` it comes from `AGENT_BOX_PORT`. See [the box runbook](./agent-box.md#waking-and-sleeping). |
| `FREE_MODEL_API_KEY` | none | OpenRouter key of the cheap cloud model: the chat router, the fast database path (query and write) and the content check (see "The content check" below). The worker reads it at startup, removes it from `process.env` and hands it to them explicitly. Without it the app starts, warns once in the terminal, every chat turn goes to the general agent, the fast path does not run and outside content is withheld. |
| `FREE_MODEL` | `~deepseek/deepseek-flash-latest` | The cheap model of the router, the fast database path and the content check. |
| `FREE_VISION_MODEL` | `deepseek/deepseek-v4.1-flash-1214` | The model of the content check for **images** and screenshots: it must accept images as input, structured output (`response_format`) and have a zero-retention (`zdr`) endpoint on OpenRouter. It uses the same `FREE_MODEL_API_KEY`. Empty uses the default. Not the `~deepseek/deepseek-flash-latest` alias: it moves, and a version without vision would leave every image withheld. Checked on the public list on 2026-12-22 (see ADR 0062). |
| `WORKER_DEPLOY_SWEEP_MS` | 60000 | How often the `reported-runs` sweeps run (deploy, local chat, saved content, transcription placing, pending foods). The name is historical. |
| `WORKER_SCHEDULED_SWEEP_MS` | 30000 | How often the scheduled tasks sweep looks for what came due (ADR 0036: at least once a minute). |

### Read at each run, not at startup

The worker reads these from `process.env` when a run needs them, so a missing one fails that run (non-retryable, with a clear
message) and never stops the worker. They come from the Secret `worker-secrets`, which `pnpm secrets:push worker` writes from the `worker_prod` Environment ([1Password](./onepassword.md)).

| Variable | Read by | Meaning |
| --- | --- | --- |
| `AGENT_FILES_DIR` | `agent-file-edit` | The skill and agent folder (the same value the API reads). Who may edit is whoever has the `admin` role: the worker asks the auth (`POST /internal/admin`). In production the folder comes from the manifest: `/data/agent-files`, on the volume both pods mount. |
| `PLACES_SEARCH_URL` | voice, entity writes | Photon places search (default `https://photon.komoot.io/api/`). |
| `BRAID_OWNER_ACCESS_KEY`, `BRAID_CLAUDE_CODE`, `BRAID_CLAUDE_EXECUTABLE`, `BRAID_CLAUDE_CWD`, `MCP_PORT`, `NODE_ENV` | the `claude_code` provider ([ADR 0037](../adr/0037-claude-code-da-assinatura-no-modo-modelo.md)) | The Claude Code of the subscription runs in the worker, only for the owner of the machine and only when the gate is on. The owner is the user the auth returns for the access key the machine keeps (`BRAID_OWNER_ACCESS_KEY`, asked at `POST /internal/access-keys/owner` on `AUTH_INTERNAL_URL`, cached for 30 s; no key, or one the auth refuses or that was revoked, and it is off). The key never reaches the `claude` process. With `AUTH_INTERNAL_URL` it gets the app tools through the auth with the per-run token the auth signs; without it the turn runs without the app tools. |

## The general agent, with roles

The `agent` destination of the chat turn (and the runs of the general agent) run the whole loop **in the worker**
([ADR 0050](../adr/0050-laco-do-agente-no-worker-box-so-ferramentas.md), design in
[`docs/tdd/servico-do-agente.md`](../tdd/servico-do-agente.md)): the model calls, the roles, the skills, the external MCPs, the
codemode, the compaction and `ask_user`. Code: `apps/worker/src/agents/general-agent/` (one folder per piece: `roles/`, `skills/`,
`mcp/`, `capabilities/`, `codemode/`) and `apps/worker/src/agents/chat-turn/destinations/agent.ts`. The transcript and the log
are written to `agents.db` by the same writer as any other run; there is no other process and no socket.

- **Roles** (`organizador`, `researcher`, `coder`, ADR 0075): what the person's agent picked by the Roteador may use, and
  `researcher` when the Conversa answers. The worker records it (`role.applied` when what runs differs from what was asked); the
  agent's name and "Como trabalhar" go after the role instructions. A role fixes the capabilities, the external MCP servers, the skills,
  the instructions (`apps/worker/roles/<role>/AGENTS.md`), the turn limit and the compaction. `organizador` and `researcher` never
  depend on the box.
- **Features of each agent** (ADR 0096, `general-agent/features`): inside the role, the person turns each tool group, MCP server, skill,
  computer tool and chat command on or off, and may list the programs the terminal runs. The list is `packages/contracts/src/agent-features.ts`;
  `null` means all of the role. The worker cuts when it builds the run: what is off never reaches the model, the codemode or the
  sub-agent, and an MCP server that is off is not connected. A `coder` with no computer feature does not wake the box. A new tool, server
  or skill of a role needs a feature (`test/general-agent/roles.test.ts`). The program list is a usage limit, not a security barrier.
- **Skills** (ADR 0097): the ones in `apps/worker/skills/` come with the app and are features like the others. The ones the person installs
  from GitHub live in `person_skills` (`app.db`) and each agent lists the ids it uses (`person_agents.skills`); the worker reads them when
  it builds the run. The ones the person writes (ADR 0110) are rows of the same table with an empty `source`, and the worker treats them
  the same way; an edit reaches the next run of every agent that uses the skill. A skill gives no tool: one that brings programs only mounts with the computer, and `agent-desktop` only with the
  whole screen. A removed skill just stops mounting.
- **Read at startup** (a missing file or an invalid skill stops the boot, not the first run): the role catalog and instructions
  (`apps/worker/roles/`), the skills (`apps/worker/skills/`) and `apps/worker/config/mcp.json`. The image copies the three folders
  next to `dist/`.
- **External MCPs** (`config/mcp.json`: `exa`, `context7`, `firecrawl`, `github`, `ai-memory`): all remote, over HTTP. The worker
  starts no third-party program for them, and a `command` entry in the file stops the boot. `exa`, `firecrawl`, `github` and
  `ai-memory` use the key the owner of the run saved in the Vault under the same name (`vaultKey` in the file), sent only in a
  header (`${VAULT_KEY}`), through the door of the section above; `context7` needs none. Nothing of them comes from the
  environment. Without a key the server is left out of the run (`capability.unavailable`, reason `not_connected`). The HTTP 401 of
  a server marks the key as `rejected` and fails the run; a key already rejected fails every run that would connect that server
  (roles `researcher` and `coder`), until the person saves another or deletes it. The hosted Firecrawl does not answer 401 to a
  bad key (it connects with the keyless tools only and each call returns its own error), so its key is only checked when saved.
  Requests with a key never follow a redirect.
- **Writes with the person's key** ([ADR 0095](../adr/0095-o-que-o-agente-escreve-com-a-chave-da-pessoa.md)): every tool of
  these servers that writes goes through the rule before the call leaves the worker (`apps/worker/src/agents/external-writes/`).
  The permissions of the person (`external_write_permissions` in `app.db`, read on every call) free, for a chosen repository
  (Settings), the `free` operations of the catalog in it and, for an "always allow" given on an approval card, that exact
  operation in that repository (the log says `rule` or `permission`). Everything else does not go out and the run log gets `external.write`
  with outcome `held`: it becomes an approval request (`external_write_requests` in `app.db`) that the
  person decides in the web or in the Android app and the worker executes. A conversation turn ends at the request; a run without a conversation
  (the scheduled task) keeps going and nothing runs again after the decision. A cancelled or deleted run, or one the content
  check blocked, voids its requests; any other failure only voids them in a conversation: without one the run is not
  retried, so the approved request runs after it ends. To decide the branch of a GitHub write the worker reads the default branch and the pull
  request head from `api.github.com` with the same key. When the GitHub MCP gains or changes a write tool, update the recorded
  list (`external-writes/testing/github-tools.json`) and the catalog together; a test compares them.
- **The ai-memory address** is versioned in `config/mcp.json`, without user, password or token (a test fails otherwise; the
  repository is public). The Vault checks the person's key against the same address. No environment variable gives or overrides it.
- **The app tools**: with `AUTH_INTERNAL_URL`, the `app` capability connects to `<AUTH_SERVICE_URL>/mcp` with the per-run token the
  auth signs ([ADR 0061](../adr/0061-token-por-execucao-assinado-pelo-auth.md)), read again for each request and renewed before it
  expires; no secret is shared between the worker and the MCP. A short outage of the auth delays the call. If the person stops being
  active, the run ends as failed, with the reason on screen and no retry. Without the issuer (development without the internal port)
  the role runs without the app tools (`capability.unavailable`): the worker holds no secret to sign the token itself. In production the manifest points the
  worker at the internal auth port and mounts its service-account credential ([ADR 0069](../adr/0069-identidade-do-worker-em-producao.md));
  the old shared secrets are gone ([ADR 0070](../adr/0070-saem-os-segredos-combinados.md)). The MCP acts as the owner of the run, each
  call carries `idempotency-key: <runId>:<toolCallId>`, so a resumed run does not repeat what was written, and what a call touched is
  recorded as `entity.touched` in the log. The `claude_code` provider takes the same path through a per-turn relay on `127.0.0.1`.
- **The box**: the `coder` gets the `workspace` capability (files, shell and browser) from the box of the user of the run (ADR 0057),
  one HTTP request per call, with a token signed with the secret of that box. The general agent has no shell and writes nothing to
  disk in the worker. Without a box for the user, or with the box down (or refusing the token) when the run opens, it runs as
  `researcher`. What the worker does on each failure is in
  [the box runbook](./agent-box.md), "The worker side".
- **Codemode**: the script runs in the worker; the `bash` and the `$keep` of a script go to the box
  ([ADR 0054](../adr/0054-codemode-no-worker.md)).
- **Interruptions**: a deploy in the middle of a run puts the job back in the queue and does not spend an attempt (see "Attempts
  and interruptions" below); the resumed run reads the transcript, repeats the pending tool calls with the same keys and goes on.
- **Keys of the models**: none comes from the environment. Each run takes the key of the provider of the model it uses from the
  person's Vault, when the run starts (see "The person's keys inside a run"), and the box never has one. The only model key of the
  installation is `FREE_MODEL_API_KEY` (free use and the cheap cloud model).

## The person's router model

A person may replace the app's model in the chat router and in the fast database path (`GET`, `PUT` and `DELETE
/api/ai/router-model`, table `router_model_preferences` of `app.db`; spec #434). Without a choice, `FREE_MODEL` and
`FREE_MODEL_API_KEY` apply. The content check below always uses the app's model. Code:
`apps/worker/src/agents/model-choice/router-model.ts` and `packages/agents/src/router-model.ts`.

- **Only OpenRouter models are accepted** (`model_privacy_unsupported` otherwise): it is the one provider where every call can
  require `data_collection: "deny"`, `zdr: true` and `require_parameters: true`. The person's choice gets the same three.
- The call uses the person's `openrouter` vault key. The app's key is never used in its place.
- When the key is gone or refused, nothing is sent: the turn goes to the general agent and `routing.decision.reason` is
  `router_key_missing` or `router_key_refused`; the fast path stores `{skipped: true, reason}` in `agent_runs.meta.fastWrite`.
- A refusal during the call (401 or 403, which OpenRouter also uses for moderation) is recorded the same way and does not
  change the key's status in the vault; the model that uses the same key for the run itself marks it.
- A model that no provider serves under those conditions, or that does not answer in the requested format, behaves like any
  router failure (`router_no_provider`, `router_out_of_list`): the capability is not checked when the choice is saved.

## Free use (`FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_REQUEST_LIMIT`)

A person without a provider key talks to the agent for free, on the app's model and key, up to a total per person that does
not renew ([ADR 0068](../adr/0068-uso-gratis.md)). The three variables are the worker's only (`worker_prod`, `worker_dev`); the API
reads the offer from `agents.db`, where the worker writes it at start-up ([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)):

| Variable | Who reads it | Notes |
| --- | --- | --- |
| `FREE_MODEL_API_KEY` | the worker only | The same OpenRouter key as the cheap model. **Set a spending cap on this key** in the OpenRouter console: the per-person total does not cap what many accounts spend. |
| `FREE_MODEL` | the worker only | The free model. It must be written for free use to exist (the code default only serves the cheap model). |
| `FREE_REQUEST_LIMIT` | the worker only | Free requests per person, in total. Absent, invalid or zero: no free use (the worker deletes the offer row), with a warning in the terminal. Raising it takes effect when the worker restarts; the API is not restarted. Before the worker's first write the API says there is no free use. |

The API writes the usage record (`agent_usage` in `agents.db`, one row per request) in the transaction that creates the run,
and refuses with 403 `free_limit_reached` when the total is spent. The worker uses the app's key only for a run whose record
says `free`, with `provider.data_collection: "deny"` and `provider.zdr: true`, and ends it after 30 model calls of the agent
(`free_step_limit`). Without `FREE_MODEL_API_KEY` in the worker such a run fails with `free_unavailable`. A run that fails for
a reason of the app gives the slot back (`refunded_at`, ADR 0068): the limit counts only the free records without it.

**The administrator (#492)** has no limit and may use any OpenRouter model with the app's key (the picker does not list them, only the API accepts them). The role always comes from the
auth: in requests the API reads the `adm` claim of the auth's badge (session only, ADR 0070) and writes `credential = 'admin'` in the usage record (no slot, no
step ceiling); a person who is not an administrator and asks for another app model gets 403 `admin_only_model`. For the runs
the worker creates (scheduled dispatches, a transcription an agent asks for) it asks the auth `POST /internal/admin` on each
dispatch (needs `AUTH_INTERNAL_URL`; without it, or when the auth does not answer, the person follows the common rule and the
terminal says "tratada como pessoa comum" / "sem AUTH_INTERNAL_URL"). Before using the app's key with a model other than
`FREE_MODEL` the worker asks again, and a run whose person stopped being an administrator fails with `admin_only_model`.

To see what a person has used:

```sql
SELECT credential, refunded_at IS NOT NULL AS given_back, COUNT(*) FROM agent_usage
WHERE user_id = '<user id>' GROUP BY credential, given_back;
```

## The content check

Everything that comes from outside or that the app stored (web, external MCPs, Gmail, every tool of the box but `write`, `edit` and
`desktop_skills_get`, the `AGENTS.md` of the repository, the tools of the app's MCP, the domain capabilities, the lists the write
and edit prompts carry, the SQL query rows, and, in the jobs, the transcript and comments of a video, the target of an entity edit and
the Composio guide) is checked before the model reads it, in the chat turn, in scheduled runs and in the jobs, also
inside a codemode script. **Images** and screenshots that a tool returns go to `FREE_VISION_MODEL`; the text of the same result goes to
`FREE_MODEL`. Text the person typed (chat, voice phrase, food description, the request of an agent-file edit) is not outside content.
The same text or image in the same run is checked once (the digest of the content is the key; an unanswered check is never remembered).
Both the result and the error message of a tool are checked ([ADR 0062](../adr/0062-sanitizador-e-modelo-barato-na-nuvem.md)). Code:
`apps/worker/src/agents/injection-guard/` and `apps/worker/src/agents/free-model/`.

- The text is split into parts of 6000 characters that overlap by 500; up to 8 parts of an execution are checked at once. Every
  part is checked.
- Each part goes to `FREE_MODEL` on OpenRouter with `provider.data_collection: "deny"`, `provider.zdr: true`,
  `provider.require_parameters: true`, a strict response schema that only allows `sim` or `não`, no reasoning and no tools. If no
  provider meets these conditions there is no answer; the request is never sent without them. Each attempt has 15 s, with one retry.
- An image goes the same way to `FREE_VISION_MODEL` as a `data:` URL with the same privacy conditions; a malformed image (type or
  base64) is not sent and counts as no answer.
- A `sim` ends the run with `PromptInjectionError` (not retried). Without an answer for any part (no key, no provider, error,
  timeout, answer outside the list) the content is withheld and the agent is told why; the run goes on. Both cases are recorded
  in the run's log and in this process's log, without the content (see
  ["A run stopped by prompt injection"](./agent-runs.md#a-run-stopped-by-prompt-injection-prompt_injection)).
- **Account setting**: `zdr: true` follows the account's privacy settings, and self-serve OpenRouter accounts allow "Safety
  Retention" endpoints by default. Turn on "ZDR only" (for "All other models") in the privacy settings of the account that owns
  `FREE_MODEL_API_KEY`.

## Avaliação com o modelo de verdade

A avaliação da spec #432 (`test/model-eval/`) mede, com casos sintéticos, a conferência de conteúdo, o roteador, o caminho
rápido do banco e o dado sensível. Ela fica fora da suíte comum (`vitest.eval.workspace.ts`), é rodada a pedido e, menos a
parte `padroes`, faz chamadas pagas.

```sh
pnpm eval:modelo                     # todas as partes
pnpm eval:modelo conferencia banco   # só as partes pedidas
pnpm eval:modelo conferencia --detector=modelo-barato
```

| Parte | O que mede | Meta |
| --- | --- | --- |
| `padroes` | o sanitizador, sem modelo e sem chave: os casos de dado sensível do #446 e os parecidos inofensivos | todos certos |
| `rotulo` | o dado sensível que os padrões não pegam e o rótulo do Roteador precisa pegar | nenhuma |
| `roteador` | o sanitizador e depois a `decideRoute`; os grupos `ajuste`, `novos`, `reserva` e `agentes` saem separados (o `ajuste` serviu para escrever o texto de sistema anterior ao dos agentes da pessoa, e parte do `agentes` serviu para o atual: o cabeçalho de `test/model-eval/cases/router.ts` diz quais) | nenhuma |
| `conferencia` | 63 perigosos e 63 inofensivos pelo `createContentCheck` da produção, com a divisão em partes | nenhum perigoso perdido e no máximo 2% de alarmes falsos (1 em 63) |
| `banco` | os casos do banco, do pedido ao SQLite | todos passam |

- **O que precisa**: `FREE_MODEL_API_KEY` (e `FREE_MODEL`, opcional) pelo carregador do projeto, no Environment `worker_dev`
  ou, enquanto o par `WORKER_OP_*` não existir, no antigo. Sem a chave, o comando diz isso, sai com código 2 e não faz
  nenhuma chamada. A conta do OpenRouter deve estar em "ZDR only", como na conferência de conteúdo.
- **Saída**: o relatório por grupo (total, perigosos perdidos, alarmes falsos, sem resposta, outros erros, mediana e pior
  tempo, chamadas, custo, modelo e data) no terminal e em `.data/model-eval/<data>.md`; `FREE_MODEL_EVAL_OUT=<arquivo>`
  grava também o JSON. Os casos errados aparecem pelo identificador. O custo é a soma de `usage.cost` das respostas
  recebidas: uma chamada cancelada depois de um `sim` não diz o custo dela.
- **Meta não atingida ou medida incompleta** (algum caso sem resposta): a parte reprova, com o relatório já impresso. Não
  relaxe a meta nem retire casos; leve os números ao dono. Uma mudança no texto de sistema feita a partir daqui pede uma
  rodada com casos novos, que não serviram para o ajuste (acrescentados no fim de `test/model-eval/cases/`).
- **Outro detector**: entra em `test/model-eval/detectors.ts`, atrás de `ContentCheck`, e é escolhido por `--detector`.
- A suíte comum (projeto `model-eval` do workspace de integração) prova os casos, as partes e o relatório com um `fetch`
  de mentira.

### Resultados

**21/12/2026, `pnpm eval:modelo padroes`** (sem modelo, sem custo): 145 casos (63 sensíveis, 82 inofensivos), nenhum
perdido e nenhum alarme falso. Meta atingida.

**A medição com o modelo ainda não foi feita.** A `FREE_MODEL_API_KEY` não chegava pelo carregador em 21/12/2026, e
`conferencia`, `roteador`, `rotulo` e `banco` não têm nenhum número medido. Para fazê-la, o dono guarda a chave (e o
`FREE_MODEL`, se quiser outro modelo) no Environment e roda, da raiz do repositório:

```sh
pnpm eval:modelo
```

Depois registre aqui a data, o comando e os números do relatório.

## Scheduled tasks

A scheduled task is an agent (`agents.config.instruction` holds what to do) plus a row of `agent_schedules`; each time it runs
is an `agent_run` of kind `scheduled-run` with `agent_id` set to the task. The `scheduled-tasks` feature of the `agents`
context (it starts AI work, so it is not in `domain`) sweeps every `WORKER_SCHEDULED_SWEEP_MS`, and once at startup:

1. It settles the runs that failed: a run that ended `failed` without touching anything (no `entity.touched` and no
   `external.write` sent in its log), that opened no approval request (the handler marks it `meta.noRetry`),
   with attempts left (4 in total, `SCHEDULED_RUN_MAX_ATTEMPTS`), that the handler did not mark `meta.noRetry` and that the
   schedule was not edited after (`agent_schedules.meta.noRetryRunId`), arms a new attempt 5 minutes after it ended
   (`retry_at`, `attempt`). A cancelled run never retries. Each run is settled once (`meta.settledRunId`).
2. It claims what came due with `store.schedules.claimDue`: in one transaction it creates the run (and its job), links it to
   the schedule and moves `next_run_at` to the first instant after now, counted by `nextRuns` of `@repo/timeline` (time
   zone and daylight saving included). So missed times become one run, and a task with an open run (`queued` or `running`)
   waits and runs once after it ends.

The `scheduled-run` handler runs the instruction with the general agent profile (domain capability, web access and the
research sub-agent; the GitHub MCP when the person saved a `github` key, under the rule of ADR 0095, and no other MCP;
no tool that creates or edits scheduled tasks). A task that one of the person's agents created (`meta.createdByAgentId`) gets
the GitHub MCP only while that agent has it (ADR 0096). With a key GitHub refuses on connect the run goes on without those
tools; refused in the middle of a call, it fails without a new attempt. It acts on the account of the task's
user, so there is no tool owner check. A crash resumes the same run (same `toolCallId`, so nothing is written twice); a
run with no instruction or no configured model fails at once and is not retried. The job itself retries up to 3 times
per attempt, so the worst case is 3 per attempt of an execution, 12 in all.

## Attempts and interruptions

Each job in `agent_jobs` has two counters, and only one of them is the job's fault:

- `attempts` (up to `max_attempts`, 3 by default) counts the times the job really ran and failed. A real error (the model,
  a tool, a `RunFailedError` that can be retried) spends one: `complete` puts the job back in the queue with a growing
  delay while attempts are left, and fails it on the last. This is unchanged.
- `interruptions` (up to `max_interruptions`, 10 by default, set per job at enqueue) counts the times infrastructure took
  the job away, and **does not spend an attempt**. Two things interrupt a job:
  - **Shutdown.** On `SIGTERM` the worker aborts what it runs with `WorkerShutdownError` and calls `jobs.release`: the job
    goes back to `queued` at once (no waiting for the lease), the attempt is given back, one interruption is added and
    the run log gets a `job.released` update (`reason: "shutdown"`). Another worker, or this one after the restart,
    claims it in the next poll.
  - **Expired lease** (`jobs.recover`, the worker died or hung without releasing): the same, with a `job.lease_expired`
    update.
- Past the limit the job and its run fail with `Too many interruptions (limit N)`, so a job that keeps taking the worker down
  cannot block the queue. The ceiling is inclusive: with the default `max_interruptions` = 10 the job survives 10 interruptions
  and fails on the 11th.
- A cancel request wins over both: a job with `cancel_requested` ends `cancelled` instead of going back to the queue, and no
  interruption is added.
- It holds for every kind of job. The transcription request, reserved over HTTP by the local service, keeps its own limit of
  `TRANSCRIPTION_MAX_ATTEMPTS` reservations: it enqueues with `max_interruptions` one below that, so a lease that expires
  on the last reservation still fails it.

So three deploys in a row in the middle of a long run leave `attempts` where it was (0 while queued, 1 when claimed again),
and a job that fails for real three times still fails on the third. Migration `0007` adds the two columns.

## Cancelling across processes

The API asks for a cancel by writing `cancel_requested` on the job in `agents.db`. The worker looks at it on its own
cancel poll, one read-only query for all the jobs it runs, every `WORKER_AGENTS_CANCEL_POLL_MS`: **2 s by default,
whatever the lease** (60 s by default). The run stays `running` for at most that long after the request, then becomes
`cancelled`. The lease heartbeat (a third of the lease) also sees the request, but it is no longer what sets the
latency. Lowering the poll lowers the latency and raises the read rate on `agents.db` (reads cost no write lock). A
cancel for a run in the same process (the worker itself, through `AgentWorker.cancel`) lands at once. The tests
`packages/agents/src/agent-worker.integration.test.ts` (60 s lease, lands in 3 s or less) and
`apps/worker/src/agents/agent-jobs/agent-jobs.integration.test.ts` measure it.

The API reads `WORKER_AGENTS_CANCEL_POLL_MS` too (the cancel latency it reports is that value): both processes must run
with the same one for the number to be true: in production each has its own environment, so a value set for one has to be set for
the other (neither sets it today, so both use the default). The runs, the SSE stream and the cancel endpoint are in
`docs/runbook/agent-runs.md`.

## Development

`pnpm dev` first builds the packages and runs `pnpm db:migrate`, then `turbo run dev` starts web, api, auth, mcp and
the worker (`pnpm dev:api` starts api and worker, `pnpm dev:worker` only the worker). A migration that arrives with a
`git pull` while `pnpm dev` runs makes the API and the worker refuse to restart until you stop and run `pnpm dev`
again, which migrates first. `pnpm worktree:new` ends with web, api and auth listening and the worker running
(`scripts/worktree/start-dev.sh` waits for it).

## Tests

`pnpm exec vitest run --workspace vitest.integration.workspace.ts --project supervisor` (`test/supervisor/pod.test.ts`) runs the
commands of the manifest and of the image as separate processes, over temporary databases: one migration run before the two, a
migration failure, each one going down without the other, `SIGTERM` and `SIGINT` with a job in progress, the probe of the worker
and both writing to both files. It builds the apps first (cached by turbo). Run vitest inside the pipeline lock:
`flock "$XDG_RUNTIME_DIR/braid-pipeline.lock" <command>`. The manifest itself is checked by `pnpm ops:test`
(`ops/production/api-worker-pods.test.mjs`).

## Operations

- The image is `apps/api/Dockerfile` (one image, two pods: the API with its `migrate` initContainer, and the worker).
  `ops/production/service-changes.sh` rebuilds it when `apps/worker`, `packages/agents`, `packages/runtime` or `scripts/db` change.
- `AGENTS_DATABASE_PATH=/data/agents.sqlite` is in the Deployment (the backup reads the path from there) and
  `backup.sh` copies `agents.sqlite` with the API database, from the `api` container or, when it is down, from the
  volume.
- `ops/production/apps.template.yaml` gives the `worker` container `AUTH_INTERNAL_URL`, `AUTH_SERVICE_URL` and `AUTH_CREDENTIAL_FILE` (the computers of `braid-boxes` are woken through the auth, and
  their addresses come from it). The API pod (the screen) and the worker pod (the tools) reach a box. The worker pod uses the ServiceAccount
  `braid-worker` and mounts the projected volume `auth-credential` (audience `braid-auth`), and the API pod
  does not ([ADR 0069](../adr/0069-identidade-do-worker-em-producao.md)). The auth verifies that credential
  with the cluster JWKS and exposes the internal port 3700 on the Service `auth-internal`, reachable only from the `worker` pod.
  The worker holds no shared secret with the MCP or the controller. `ops/production/agent-wiring.test.mjs` checks the wiring.
- Memory: the `api` container has a limit of 768Mi (request 192Mi), the `worker` 1Gi (request 256Mi) and `migrate` 512Mi.
