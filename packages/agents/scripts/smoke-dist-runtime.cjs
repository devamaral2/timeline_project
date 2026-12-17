#!/usr/bin/env node
/**
 * Fumaca do `dist` para os pontos de entrada do servico do agente (ADR 0050), no `node` de verdade:
 *
 *   service-protocol  carrega `@repo/agents/service-protocol` com um hook que PROIBE o pi e o banco, e valida uma
 *                     mensagem `start` e um `end`;
 *   runtime           carrega `@repo/agents/runtime` com um hook que PROIBE o banco (`node:sqlite`, `@repo/sqlite`) e
 *                     confere que o `runLoop` e o `streamAtEffort` existem.
 */
const { registerHooks } = require("node:module");
const assert = require("node:assert/strict");

const forbidden = (specifier, deny) => deny.some((prefix) => specifier === prefix || specifier.startsWith(prefix));

function guard(deny) {
  const hit = [];
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (forbidden(specifier, deny)) hit.push(specifier);
      return nextResolve(specifier, context);
    },
  });
  return hit;
}

const mode = process.argv[2];

if (mode === "service-protocol") {
  const hit = guard(["@earendil-works/", "node:sqlite", "@repo/sqlite"]);
  const protocol = require("@repo/agents/service-protocol");
  const start = protocol.parseWorkerMessage(
    JSON.stringify({ type: "start", runId: "r1", userId: "u1", model: { provider: "p", model: "m", effort: "low" }, prompt: "oi" }),
  );
  assert.equal(start.type, "start");
  const end = protocol.parseServiceMessage(protocol.encodeMessage({ type: "end", reason: "done" }));
  assert.equal(end.type, "end");
  assert.deepEqual(hit, [], `o protocolo nao pode carregar ${hit.join(", ")}`);
  console.log("service-protocol: ok");
} else if (mode === "runtime") {
  const hit = guard(["node:sqlite", "@repo/sqlite"]);
  const runtime = require("@repo/agents/runtime");
  assert.equal(typeof runtime.runLoop, "function");
  assert.equal(typeof runtime.streamAtEffort, "function");
  assert.equal(typeof runtime.loadPi, "function");
  assert.deepEqual(hit, [], `o runtime nao pode carregar ${hit.join(", ")}`);
  console.log("runtime: ok");
} else {
  const { spawnSync } = require("node:child_process");
  for (const name of ["service-protocol", "runtime"]) {
    const run = spawnSync(process.execPath, [__filename, name], { encoding: "utf8" });
    process.stdout.write(run.stdout);
    process.stderr.write(run.stderr);
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
}
