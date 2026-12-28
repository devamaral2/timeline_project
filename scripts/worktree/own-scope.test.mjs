import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const LIB = fileURLToPath(new URL("./lib.sh", import.meta.url));

// Roda um comando com o prefixo do `own_scope` e um systemd-run falso, que anota os argumentos e executa o comando do fim.
function run({ systemd, cgroup = "0::/user.slice/app.slice/terminal.scope" }) {
  const dir = mkdtempSync(join(tmpdir(), "braid-scope-"));
  try {
    const calls = join(dir, "calls");
    writeFileSync(calls, "");
    const cgroupFile = join(dir, "cgroup");
    writeFileSync(cgroupFile, `${cgroup}\n`);
    const stub = join(dir, "systemd-run");
    writeFileSync(stub, `#!/usr/bin/env bash
echo "$*" >>'${calls}'
${systemd ? "" : "exit 1"}
while [[ "$1" == --* ]]; do shift; done
exec "$@"
`);
    chmodSync(stub, 0o755);
    const script = `set -euo pipefail; source '${LIB}'; own_scope braid-dev-x; echo "pid $$"; "\${OWN_SCOPE[@]}" sh -c 'echo "segredo $SEGREDO"'`;
    const result = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, SEGREDO: "abc", BRAID_CGROUP_FILE: cgroupFile },
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls: readFileSync(calls, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("o comando roda numa unidade propria, com o ambiente herdado e fora da linha de comando", () => {
  const result = run({ systemd: true });
  assert.equal(result.status, 0, result.stderr);
  const pid = /^pid (\d+)$/m.exec(result.stdout)[1];
  assert.match(result.calls, new RegExp(`^--user --scope --collect --quiet --unit=braid-dev-x-${pid} --property=OOMPolicy=continue sh -c`, "m"));
  assert.match(result.stdout, /^segredo abc$/m);
  assert.doesNotMatch(result.calls, /abc/);
});

test("sem o systemd do usuario o comando roda do mesmo jeito, sem unidade", () => {
  const result = run({ systemd: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^segredo abc$/m);
  assert.doesNotMatch(result.calls, /--unit/);
});

test("chamado de um agente do T3 Code, continua sob o teto de memoria dos agentes; de fora, nao entra nele", () => {
  const agent = run({ systemd: true, cgroup: "0::/user.slice/app.slice/app-t3code.slice/app-t3code-agents.slice/t3code-claude-1.scope" });
  assert.equal(agent.status, 0, agent.stderr);
  assert.match(agent.calls, /--unit=\S+ .*--slice=app-t3code\.slice sh -c/);
  assert.doesNotMatch(run({ systemd: true }).calls, /--slice/);
});
