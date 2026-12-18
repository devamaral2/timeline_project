#!/usr/bin/env node
/**
 * Fumaca do `dist` da entrada do laco do agente no worker (ADR 0050), no `node` de verdade:
 *
 *   runtime  carrega `@repo/agents/runtime` com um hook que PROIBE o banco (`node:sqlite`, `@repo/sqlite`) e
 *            confere que o `runLoop` e o `streamAtEffort` existem.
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

if (mode === "runtime") {
  const hit = guard(["node:sqlite", "@repo/sqlite"]);
  const runtime = require("@repo/agents/runtime");
  assert.equal(typeof runtime.runLoop, "function");
  assert.equal(typeof runtime.streamAtEffort, "function");
  assert.equal(typeof runtime.loadPi, "function");
  assert.deepEqual(hit, [], `o runtime nao pode carregar ${hit.join(", ")}`);
  console.log("runtime: ok");
} else {
  const { spawnSync } = require("node:child_process");
  const run = spawnSync(process.execPath, [__filename, "runtime"], { encoding: "utf8" });
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  if (run.status !== 0) process.exit(run.status ?? 1);
}
