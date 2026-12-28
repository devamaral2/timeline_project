import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { findWorkerProcess, selectAppProcesses } from "./dev-processes.mjs";

const DIR = "/work/arvore";
const proc = (pid, ppid, cwd, command) => ({ pid, ppid, cwd, command });

describe("o worker de desenvolvimento", () => {
  const child = proc(30, 20, `${DIR}/apps/worker`, "node --require /x/tsx/dist/preflight.cjs --import file:///x/tsx/dist/loader.mjs src/main.ts");
  const parent = proc(20, 10, `${DIR}/apps/worker`, "node /x/tsx/dist/cli.mjs watch src/main.ts");

  test("e o filho do tsx watch que roda src/main.ts em apps/worker", () => {
    assert.equal(findWorkerProcess([parent, child], DIR)?.pid, 30);
  });

  test("so o tsx watch pai de pe (o filho caiu) nao conta como worker rodando", () => {
    assert.equal(findWorkerProcess([parent], DIR), undefined);
  });

  test("o build de producao (dist/main.js) tambem conta", () => {
    assert.equal(findWorkerProcess([proc(40, 1, `${DIR}/apps/worker`, "node dist/main.js")], DIR)?.pid, 40);
  });

  test("a API, o worker de outra worktree e uma worktree aninhada nao contam", () => {
    const api = proc(50, 1, `${DIR}/apps/api`, "node --import x src/main.ts");
    const other = proc(60, 1, "/work/outra/apps/worker", "node dist/main.js");
    const nested = proc(70, 1, `${DIR}/.worktrees/filha/apps/worker`, "node dist/main.js");
    assert.equal(findWorkerProcess([api, other], DIR), undefined);
    assert.equal(findWorkerProcess([nested], DIR), undefined);
  });

  test("o stop encerra o worker junto com o resto: o tsx watch dele e reconhecido como processo da aplicacao", () => {
    const wrapper = proc(10, 1, DIR, `node ${DIR}/scripts/onepassword/exec.mjs sh -c pnpm run dev:prepare && turbo run dev`);
    const selected = selectAppProcesses([wrapper, parent, child], DIR);
    assert.deepEqual(selected.map((entry) => entry.pid).sort(), [10, 20, 30]);
  });
});

describe("o stop com um teste rodando na mesma worktree", () => {
  const esbuild = `${DIR}/node_modules/.pnpm/@esbuild/linux-x64/bin/esbuild --service=0.21.5 --ping`;
  const next = "node ../../scripts/onepassword/service.mjs web next dev -p 40001";
  const pids = (processes) => selectAppProcesses(processes, DIR).map((entry) => entry.pid).sort();

  test("poupa o esbuild do vitest e o next dev do e2e, pela fila ou chamados direto", () => {
    const queued = [proc(10, 1, DIR, "bash scripts/gate/slot.sh cross-env X=1 vitest run"), proc(11, 10, DIR, "node (vitest 1)"), proc(12, 11, DIR, esbuild)];
    const direct = [proc(20, 1, DIR, `node ${DIR}/node_modules/@playwright/test/cli.js test --config test/e2e/playwright.config.ts`), proc(21, 20, `${DIR}/apps/web`, next)];
    const vitest = [proc(30, 1, DIR, `node ${DIR}/node_modules/vitest/vitest.mjs run`), proc(31, 30, DIR, esbuild)];
    assert.deepEqual(pids([...queued, ...direct, ...vitest]), []);
  });

  test("a aplicacao e o esbuild orfao continuam sendo encerrados", () => {
    const agent = proc(40, 1, DIR, "zsh -c pnpm exec vitest run && pnpm dev");
    assert.deepEqual(pids([agent, proc(41, 40, `${DIR}/apps/web`, next), proc(42, 1, DIR, esbuild)]), [41, 42]);
  });
});
