# The worker and the container supervisor

The API container runs two Node processes, `apps/api` and `apps/worker`, under a small supervisor
([ADR 0038](../adr/0038-worker-em-segundo-processo-sob-supervisor.md)). The worker is organised by context:

- `agents`: AI flows over `packages/agents` and `agents.db`. The job loop (`agent-jobs`) runs the handler of each job kind,
  and each AI flow registers its handler there. The scheduled tasks (ADR 0036) live here too, in
  `src/agents/scheduled-tasks/`: the `scheduled-tasks` sweep and the `scheduled-run` handler (see below). It also runs
  `reported-runs`: the lifecycle sweep of the runs that an outside reporter keeps (no job drives them). Today that is the
  deploy run of the local pipeline (ADR 0031): a `running` run with no report for 10 minutes becomes `failed` with phase
  `interrupted`, and the log text of runs finished 30 days ago is removed. The local chat sweep (ADR 0032, S24) is the
  sibling feature in `src/agents/reported-runs/local-chat/`: an open `local-chat-turn` run with no report for 5 minutes
  (`updated_at`) is closed `failed` with phase `interrupted`, at the instant of its last report.
- `domain`: deterministic product jobs over `packages/domain` and `app.db`. Today none: the deploy lifecycle sweep
  (ADR 0031) lived here while the deploy was a task of `app.db`, and moved to `agents/reported-runs` when it became a
  run of `agents.db` (#354, D9; note on ADR 0038, whose "domain" example was the deploy sweep). The context stays as a
  skeleton.

The two apps never import each other. What both need lives in packages: `@repo/runtime` (logger, root `.env`
loading, the sweeper clock), `@repo/domain` (`appDatabasePath`, the deploy snapshot rules) and `@repo/agents`.

## Startup, in this order

`scripts/supervisor/entrypoint.mjs`, the Docker `CMD` (inside `scripts/onepassword/exec.mjs`, which forwards `SIGTERM`
and `SIGINT` to it):

1. `scripts/supervisor/migrate.cjs` applies the migrations of `app.db` (the old `api.sqlite`) and then of `agents.db`,
   once. `pnpm db:migrate` runs the same script.
2. The API and the worker start side by side. Both only open the files, already migrated, and refuse a file that does
   not exist, has a pending migration or comes from a newer build. Neither migrates, so there is no startup race.
3. If either process exits without being asked, even with code 0, the supervisor sends `SIGTERM` to the other and exits
   with an error: the pod restarts whole. The TCP probe on port 3001 cannot see a dead worker, this is what covers it.
4. `SIGTERM` or `SIGINT` goes to both. A second signal is ignored. Whoever is still up after
   `SUPERVISOR_KILL_AFTER_MS` (25 s, under the 30 s Kubernetes grace) gets `SIGKILL` and the pod exits with an error.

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
| `AGENT_LLM_PROVIDER` | none | pi provider id of the general agent. With it or the model missing, runs fail with a clear error. |
| `AGENT_LLM_MODEL` | none | Model id of the general agent. |
| `WORKER_DEPLOY_SWEEP_MS` | 60000 | How often the `reported-runs` sweep (deploy runs) runs. |
| `WORKER_SCHEDULED_SWEEP_MS` | 30000 | How often the scheduled tasks sweep looks for what came due (ADR 0036: at least once a minute). |
| `SUPERVISOR_KILL_AFTER_MS` | 25000 | Grace before the supervisor kills what did not stop. |

## Scheduled tasks

A scheduled task is an agent (`agents.config.instruction` holds what to do) plus a row of `agent_schedules`; each time it runs
is an `agent_run` of kind `scheduled-run` with `agent_id` set to the task. The `scheduled-tasks` feature of the `agents`
context (it starts AI work, so it is not in `domain`) sweeps every `WORKER_SCHEDULED_SWEEP_MS`, and once at startup:

1. It settles the runs that failed: a run that ended `failed` without touching anything (no `entity.touched` in its log),
   with attempts left (4 in total, `SCHEDULED_RUN_MAX_ATTEMPTS`), that the handler did not mark `meta.noRetry` and that the
   schedule was not edited after (`agent_schedules.meta.noRetryRunId`), arms a new attempt 5 minutes after it ended
   (`retry_at`, `attempt`). A cancelled run never retries. Each run is settled once (`meta.settledRunId`).
2. It claims what came due with `store.schedules.claimDue`: in one transaction it creates the run (and its job), links it to
   the schedule and moves `next_run_at` to the first instant after now, counted by `nextRuns` of `@repo/timeline` (time
   zone and daylight saving included). So missed times become one run, and a task with an open run (`queued` or `running`)
   waits and runs once after it ends.

The `scheduled-run` handler runs the instruction with the general agent profile (domain capability, web access and the
research sub-agent; no MCP, no Hermes, no tool that creates or edits scheduled tasks). It acts on the account of the task's
user, so there is no tool owner check. A crash resumes the same run (same `toolCallId`, so nothing is written twice); a
run with no instruction or no configured model fails at once and is not retried. The old API sweep and the `app.db` rows
of `cron` tasks still exist until the cutover removes them.

The reported-run sweeps (deploy and local chat) follow the same rule once those runs live in `agents.db`: they move to the
`agents` context as the `reported-runs` feature (slices S23 and S24; the local chat one is in), and the `domain` context keeps
only its skeleton until a deterministic job needs it. ADR 0038 still has to be amended for this move.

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
with the same one for the number to be true (they do inside the one container). The runs, the SSE stream and the cancel
endpoint are in `docs/runbook/agent-runs.md`.

## Development

`pnpm dev` first builds the packages and runs `pnpm db:migrate`, then `turbo run dev` starts web, api, auth, mcp and
the worker (`pnpm dev:api` starts api and worker, `pnpm dev:worker` only the worker). A migration that arrives with a
`git pull` while `pnpm dev` runs makes the API and the worker refuse to restart until you stop and run `pnpm dev`
again, which migrates first. `pnpm worktree:new` ends with web, api and auth listening and the worker running
(`scripts/worktree/start-dev.sh` waits for it).

## Tests

`pnpm exec vitest run --workspace vitest.integration.workspace.ts --project supervisor` boots the real entrypoint with
the built API and worker over temporary databases (single migration run, fail-fast in both directions, `SIGTERM` and
`SIGINT`, both processes writing to both files). It builds the apps first (cached by turbo). Run vitest inside the
pipeline lock: `flock "$XDG_RUNTIME_DIR/braid-pipeline.lock" <command>`.

## Operations

- The image is `apps/api/Dockerfile` (one image, two processes). `ops/production/service-changes.sh` rebuilds it when
  `apps/worker`, `packages/agents`, `packages/runtime` or `scripts/supervisor` change.
- `AGENTS_DATABASE_PATH=/data/agents.sqlite` is in the Deployment (the backup reads the path from there) and
  `backup.sh` copies `agents.sqlite` with the API database, from the same pod or, when the container is down, from the
  volume.
- The memory limit is 1280Mi for the two processes (request 384Mi).
