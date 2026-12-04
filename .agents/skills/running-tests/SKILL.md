---
name: running-tests
description: Run and diagnose this monorepo's Vitest and Playwright tests, including workspace and file filters.
---

# Running tests

Run commands from the repository root. During normal feature development, use
the quiet unit-test command:

```bash
pnpm run --silent test:unit:ai
```

`test:ai` is an alias for the same unit-test suite. Every `:ai` script lists each test (one line per test, plus a summary). The unit and integration `:ai` scripts also leave out the tests' own `console.log` output and Node warnings; E2E output (the Playwright `list` reporter) is shown as is. Integration tests and E2E
tests should run only after the corresponding flow is integrated.

## Test commands

```bash
pnpm test:unit                                  # full unit-test output
pnpm run --silent test:unit:ai path/to/test  # one unit-test file
pnpm run --silent test:integration:ai --project api-integration
pnpm test:e2e                                   # full Playwright output
```

### E2E profiles: desktop and mobile

`test/e2e/playwright.config.ts` defines two Playwright projects over the same spec files: `desktop` (the whole suite,
except scenarios tagged `@mobile-only`) and `mobile` (390x844, `isMobile`, touch; only scenarios tagged `@mobile` or
`@mobile-only`). A plain `test:e2e` / `test:e2e:ai` runs both, and the `list` reporter prefixes each test with its
project (`[mobile] › ...`). Select one profile with the flag and no `--` (pnpm forwards it; a literal `--` makes
Playwright ignore the filter and run everything):

```bash
pnpm run test:e2e:ai --project=mobile
pnpm run test:e2e:ai --project=desktop
pnpm run test:e2e:ai --project=mobile test/e2e/mobile-navigation.e2e.spec.ts   # profile + file
```

Tag a scenario with `test("title", { tag: "@mobile" }, async (...) => ...)` (title unchanged, still runs on desktop);
use `@mobile-only` for scenarios that only make sense on a phone (they skip `desktop`). Keep the mobile subset small
(create, open and edit a task, bottom navigation bar, agenda); do not tag the whole suite.

### E2E scenarios, one test, random order

Full runbook: `docs/runbook/e2e.md` (scenarios, budget, shuffle, diagnosis). One line per spec file in `test/e2e/`
(one user per file; exact titles with `pnpm exec playwright test --config test/e2e/playwright.config.ts --list`):

- `login-flow`, `login-failure`, `session`: sign in reaches the API, bad credentials, `?next=` return, expired session, sign out.
- `invites`: valid invite creates the account; missing, invalid, expired or used code is refused.
- `task-create`, `task-detail`, `task-subtasks`, `task-list-states`: create, detail, edit, complete/undo, conflicts, subtasks, empty/error/long list.
- `task-boundary`, `projects`, `artifacts`, `share-link`: another user sees and changes nothing (UI and API), projects, notes, share link (valid, invalid, revoked).
- `agenda`: UTC-midnight tasks on the Sao Paulo day, recurrence time, month switching.
- `chat-hermes`, `chat-hermes-falha`: chat status and answer, model failure with retry, chat task. Shared helpers: `chat.ts`; `task-form.ts` (`createTaskThroughForm`).
- `pages-sweep`: every web page opens with no page error, `console.error` or external request.
- `mobile-navigation`: bottom bar (`mobile` profile only).

Run one file or one scenario, with no `--` (a literal `--` makes Playwright run everything):

```bash
pnpm run test:e2e:ai test/e2e/agenda.e2e.spec.ts
pnpm run test:e2e:ai -g "near UTC midnight"
```

Random order: `BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai` shuffles the spec files (seed printed as
`[e2e] ordem aleatoria, semente N`) and turns on `fullyParallel`; `BRAID_E2E_SHUFFLE=<N>` replays a seed. Playwright has
no shuffle inside a file; use `--workers=4` to spread one file's scenarios over workers. In this mode projects are named
`desktop:<file>`/`mobile:<file>`: filter with `--project='mobile*'`. CI runs with `BRAID_E2E_SHUFFLE=1`.

Diagnosing a failure: open `test/e2e/test-results/<test>/trace.zip` (below); `error-context.md` next to it has the page
accessibility tree at the failure; network and console tabs of the trace show API errors.

### Playwright trace of a failed E2E test

A failing E2E test leaves `trace.zip` (actions, screenshots, network, console) under
`test/e2e/test-results/<test>/` (git-ignored); the failure output prints the path. Open it with:

```bash
pnpm exec playwright show-trace test/e2e/test-results/<test>/trace.zip
```

It needs a graphical session; without one, drop the zip on <https://trace.playwright.dev> (read in the browser, nothing
uploaded). `BRAID_E2E_OUTPUT_DIR` moves that folder: the local pipeline sets it to `logs/<sha>/e2e-results/` and prints the
trace paths at the end of the `e2e` step log (see `docs/runbook/pipeline-local.md`); CI uploads the folder as the
`playwright-traces` artifact when the `e2e` job fails.

Use `test:integration` for API/Auth integration tests and `test:e2e` for the
full Web → Auth → API flow.

The quiet reporter prints `Tests pass` on success. On failure, it prints the
first failing test and the total number of failures; use the full-output
commands above when more context is needed.

## Workspace behavior

`vitest.workspace.ts` resolves `@repo/*` packages directly from TypeScript
source, so unit tests do not require a build first. Unit-test workspaces are:
`web`, `mobile`, `api`, `auth`, `contracts`, `timeline`, and `theme`.

The `mobile` workspace runs in Node and includes only `*.test.ts`; React Native
component rendering requires a native runtime and is not supported by this
Vitest setup.

When a test fails, first rerun the narrowest relevant file or workspace with
full output. Fix the underlying failure instead of weakening or skipping the
test.
