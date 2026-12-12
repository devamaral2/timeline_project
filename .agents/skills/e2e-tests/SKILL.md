---
name: e2e-tests
description: Use when adding or changing Playwright scenarios through the real web, Auth, and API chain with external dependencies mocked.
---

# Adding E2E scenarios

Single source for scenarios, profiles, random order, time budget and trace diagnosis: `docs/runbook/e2e.md`. Read it
before adding a scenario; this page is the short checklist.

- Add `test/e2e/*.e2e.spec.ts` and start with `const { test } = signedInTest(__filename)` (`test/e2e/signed-in-test.ts`). It creates two real Auth users for the file (`owner`, `other`), logs each in once, and gives the fixtures `page` (already signed in as `owner`), `owner`, `other` and `otherPage` (signed in as `other`, for ownership boundaries). Use `createE2eUserForFile(__filename)` in a plain `@playwright/test` `beforeAll` only for flows that need a screen without a ready session (login, invites, session).
- Scenarios must not depend on each other or on order. In random mode (`BRAID_E2E_SHUFFLE`) `fullyParallel` is on: with more than one worker, scenarios of one file run in different workers, each with its own `beforeAll` (new users). Prepare each scenario's data inside the scenario (`test/e2e/task-api.ts`), never in module scope shared by tests. Files run in parallel with each other.
- Drive the real UI with Playwright through Next → Auth → API and assert user-visible results plus important persisted effects. Direct DB access is only for fixtures/assertions, never a replacement for a user action. Browser requests to external hosts are already blocked by `signedInTest` (`blockExternalBrowserRequests`); call it yourself on pages from `browser.newContext()` or in plain specs.
- Reuse the helpers in `test/e2e/` (list in `docs/runbook/e2e.md`): `webUrl`, `task-api.ts`, `task-form.ts`, `chat.ts`, `login-screen.ts`, `profiles.ts` (`MOBILE`), `timeline-day.ts`. Look there before creating one.
- Agent runs (assistant, history, run detail): the real worker and a scripted model run in the e2e (see "Worker e modelo no e2e" in `docs/runbook/e2e.md`). Start a run through the real UI (`startRunThroughAssistant` in `test/e2e/agent-runs.e2e.spec.ts`) with a prompt word that matches an `AGENT_SCRIPTS` entry in `test/e2e/model-mocks.mjs`, then read the result with `waitForRun`/`readRun` (`test/e2e/agent-runs-seam.ts`); `enqueueHeldRun` makes a run the worker never picks up. Screens for run kinds the backend does not create yet (deploy, scheduled-run, transcription, save-content) are covered by component tests with the fake API; do not fake them in the e2e.
- Mock all external HTTP via `test/e2e/external-mocks.mjs` (models in `model-mocks.mjs`), loaded only in E2E service processes. Keep internal service calls real. Never allow a real email, OpenRouter, broker, or other external call; add explicit non-HTTP publisher fakes when a flow needs them.
- Map applicable success, loading/navigation, validation, auth/ownership, persistence, conflict/retry, and external-failure behavior before adding tests. Cover all expected behavior for the integrated feature, not just one happy path. Tag the few scenarios worth running on the phone with `MOBILE`.
- Reuse `test/e2e/global-setup.ts`: temporary SQLite files for the API and the Auth, migrations, real service startup, and teardown. Do not create per-scenario databases or globally truncate shared tables; clean only file-owned users/data.
- During feature development run only `npm run --silent test:unit:ai`. After the frontend and both services form the intended flow, run `npm run --silent test:e2e:ai`; use `test:e2e` for full output. Relevant integrated service tests run with `test:integration(:ai)`.
