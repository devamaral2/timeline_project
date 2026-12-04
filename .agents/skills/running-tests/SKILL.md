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

### E2E

Full runbook (single source): `docs/runbook/e2e.md` (desktop/mobile profiles, scenarios per file, random order, time
budget, trace diagnosis). Run commands with no `--` (pnpm forwards flags; a literal `--` makes Playwright ignore the
filter and run everything):

```bash
pnpm run test:e2e:ai test/e2e/agenda.e2e.spec.ts          # one file
pnpm run test:e2e:ai -g "near UTC midnight"               # one scenario by title
pnpm run test:e2e:ai --project=mobile                     # one profile (desktop | mobile)
BRAID_E2E_SHUFFLE=1 pnpm run test:e2e:ai                  # random file order (prints the seed); manual only
```

A failing scenario leaves `trace.zip` under `test/e2e/test-results/<test>/` (the pipeline: `logs/<sha>/e2e-results/`): `pnpm exec playwright show-trace <trace.zip>`.

No test runs on GitHub Actions: the CI workflow only lints, typechecks and builds. Tests run on your machine
(run them in the worktree before merging) and in the local pipeline, which only tests `origin/main` after the
merge (`docs/runbook/pipeline-local.md`).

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
