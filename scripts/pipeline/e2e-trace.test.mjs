import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { E2E_OUTPUT_ENV, e2eOutputDir, findTraces, traceHint, withE2eTrace } from "./e2e-trace.mjs";
import { runStep } from "./run.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "e2e-trace-"));

function fakeResults(dir, names) {
  for (const name of names) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "trace.zip"), "zip");
    writeFileSync(join(dir, name, "error-context.md"), "ctx");
  }
}

test("findTraces acha so os trace.zip, em ordem, e nao quebra com a pasta ausente", () => {
  const dir = tmp();
  fakeResults(dir, ["b-test-chromium", "a-test-chromium"]);
  assert.deepEqual(findTraces(dir).map((file) => file.slice(dir.length + 1)), [
    join("a-test-chromium", "trace.zip"),
    join("b-test-chromium", "trace.zip"),
  ]);
  assert.deepEqual(findTraces(join(dir, "nao-existe")), []);
});

test("a mensagem de falha diz onde esta o rastro e como abri-lo", () => {
  const dir = tmp();
  fakeResults(dir, ["task-create-cria-chromium"]);
  const hint = traceHint(dir);
  assert.match(hint, new RegExp(`em ${dir}`));
  assert.match(hint, /task-create-cria-chromium\/trace\.zip/);
  assert.match(hint, new RegExp(`pnpm exec playwright show-trace ${dir}/task-create-cria-chromium/trace\\.zip`));
});

test("sem trace.zip a mensagem diz que nao houve rastro, em vez de mandar abrir um arquivo que nao existe", () => {
  const hint = traceHint(join(tmp(), "vazio"));
  assert.match(hint, /nenhum trace\.zip/);
  assert.doesNotMatch(hint, /show-trace/);
});

test("so a etapa e2e ganha o diretorio do rastro (dentro da pasta de logs) e a mensagem de falha", () => {
  const e2e = withE2eTrace({ name: "e2e", command: "pnpm", args: [] }, "/logs/sha");
  assert.equal(e2e.env[E2E_OUTPUT_ENV], e2eOutputDir("/logs/sha"));
  assert.equal(e2eOutputDir("/logs/sha"), "/logs/sha/e2e-results");
  assert.equal(typeof e2e.afterFailure, "function");
  const unit = { name: "unit", command: "pnpm", args: [] };
  assert.equal(withE2eTrace(unit, "/logs/sha"), unit);
});

test("runStep passa o env da etapa e, quando ela falha, acrescenta ao log a mensagem da propria etapa", async () => {
  const logDir = tmp();
  const step = {
    name: "e2e",
    command: "node",
    args: ["-e", `console.log("env=" + process.env.${E2E_OUTPUT_ENV}); process.exit(1)`],
    env: { [E2E_OUTPUT_ENV]: "/onde/for" },
    afterFailure: () => "\nRASTRO AQUI\n",
  };
  const result = await runStep(step, { cwd: process.cwd(), env: process.env, logDir });
  assert.equal(result.ok, false);
  const log = readFileSync(result.log, "utf8");
  assert.match(log, /env=\/onde\/for/);
  assert.match(log, /RASTRO AQUI/);

  const passed = await runStep({ ...step, args: ["-e", "0"] }, { cwd: process.cwd(), env: process.env, logDir });
  assert.equal(passed.ok, true);
  assert.doesNotMatch(readFileSync(passed.log, "utf8"), /RASTRO AQUI/);
});

test("falha ao lancar o comando finaliza a etapa uma vez so, com o rodape no log quando o runStep resolve", async () => {
  const logDir = tmp();
  const step = { name: "e2e", command: "/nao/existe/braid-comando", args: [], afterFailure: () => "\nRASTRO AQUI\n" };
  let finished = 0;
  const reporter = { stepStarted() {}, stepFinished() { finished += 1; } };
  const result = await runStep(step, { cwd: process.cwd(), env: process.env, logDir, reporter });
  assert.equal(result.ok, false);
  assert.equal(result.code, 127);
  assert.equal(finished, 1);
  assert.match(readFileSync(result.log, "utf8"), /RASTRO AQUI/);
});
