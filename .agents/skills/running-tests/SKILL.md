---
name: running-tests
description: Run and diagnose this monorepo's Vitest and Playwright tests, including project and file filters.
---

# Running tests

Run commands from the repository root. Several agents share this machine, so test the **narrowest** set that reaches the
change, and everything once, at the end.

While working, run the tests that import the files you changed:

```bash
pnpm test:related apps/web/src/lib/x.ts packages/domain/src/y.ts   # unit
pnpm test:related:integration apps/api/src/z.ts                    # integration
```

`No test files found` (exit code 1) means no test of that suite imports the file: check the path, try the other suite, or
write the test.

A request or a fix ends with those narrow tests: report that they passed and that the full battery is still pending. Run
`pnpm gate` once, when the work of the whole conversation is closed and about to leave by push or PR, in the background,
until it prints `Bateria completa`. It runs biome, typecheck, build and every test of the repository, and `git push` refuses
content that did not pass it. A delegated agent stops at the narrow tests. Steps, resuming and failures: `docs/runbook/bateria-e-fila.md`.

Every `pnpm` test script waits for a slot in a machine-wide queue; `[fila] ... aguardando` on stderr is normal waiting.
For a tool without a script, use `bash scripts/gate/slot.sh <command>`.

## Test commands

```bash
pnpm run --silent test:unit:ai --project web     # one unit project, one line per test
pnpm test:unit                                  # the whole unit suite, full output
pnpm run --silent test:unit:ai path/to/test  # one unit-test file
pnpm run --silent test:integration:ai --project api-integration
pnpm test:e2e                                   # full Playwright output
pnpm --filter @repo/mobile run test --tests '*ClassName*'   # one Android test class
```

The `:ai` scripts print one line per test plus a summary, and leave out the tests' own `console.log` output.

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

No test runs on GitHub Actions: the CI workflow only lints, typechecks and builds. Tests run in `pnpm gate`, before the
push, and in the local pipeline, which only tests `origin/main` after the merge (`docs/runbook/pipeline-local.md`).

Use `test:integration` for API/Auth integration tests and `test:e2e` for the
full Web → Auth → API flow.

## Projects

`vitest.shared.mts` resolves `@repo/*` packages directly from TypeScript
source, so unit tests do not require a build first. The `name` fields of `vitest.config.mts` and
`vitest.integration.config.mts` are the values `--project` takes. A new package needs its alias in
`vitest.shared.mts` and a project in the config of each suite it has: the battery fails when a test file is in no suite.

When a test fails, first rerun the narrowest relevant file or project with
full output. Fix the underlying failure instead of weakening or skipping the
test.
