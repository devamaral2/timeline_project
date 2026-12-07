import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./hosts.sh", import.meta.url));

// `hosts.sh check x` com um getent falso: sai com 2 (nome desconhecido) nas
// primeiras `failures` consultas e depois responde `ip`.
function check({ failures, ip = "127.0.0.1", timeout }) {
  const dir = mkdtempSync(join(tmpdir(), "braid-hosts-"));
  try {
    const calls = join(dir, "calls");
    writeFileSync(calls, "");
    const stub = join(dir, "getent");
    writeFileSync(stub, `#!/usr/bin/env bash
echo x >>'${calls}'
(($(wc -l <'${calls}') > ${failures})) || exit 2
echo '${ip}      x.braid.local'
`);
    chmodSync(stub, 0o755);
    const run = spawnSync("bash", [SCRIPT, "check", "x"], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, BRAID_HOSTS_CHECK_TIMEOUT: String(timeout) },
    });
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, calls: readFileSync(calls, "utf8").split("\n").length - 1 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("check espera o nome passar a resolver", () => {
  const result = check({ failures: 3, timeout: 10 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls, 4);
  assert.match(result.stdout, /x\.braid\.local resolve para 127\.0\.0\.1/);
});

test("check desiste no prazo e diz por que", () => {
  const result = check({ failures: 1000, timeout: 1 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /x\.braid\.local NAO resolve para 127\.0\.0\.1 depois de 1s \(getent: 'vazio', saida 2\)/);
});

test("check recusa um nome que aponta para outro endereco", () => {
  const result = check({ failures: 0, ip: "10.0.0.1", timeout: 1 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /getent: '10\.0\.0\.1', saida 0/);
});
