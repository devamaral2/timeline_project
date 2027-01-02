// O `dev.sh` leva ao aparelho so o Auth: e ele que confere o bearer do app e repassa `/api/*` a API com o cracha (ADR 0070). A
// porta da API responde 401 ao app. Roda o script de verdade, com um `adb` e um `pnpm` que so anotam como foram chamados.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");

/** Roda o `dev.sh` com este `.env.local` e devolve as chamadas ao `adb` e ao `pnpm`, na ordem. */
function dev(envFile) {
  const dir = mkdtempSync(join(tmpdir(), "braid-mobile-dev-"));
  try {
    const calls = join(dir, "calls");
    mkdirSync(join(dir, "bin"));
    for (const tool of ["adb", "pnpm"]) {
      writeFileSync(join(dir, "bin", tool), `#!/bin/bash\necho "${tool} $*" >> "${calls}"\n`);
      chmodSync(join(dir, "bin", tool), 0o755);
    }
    writeFileSync(join(dir, "env"), envFile);
    const result = spawnSync("bash", [join(HERE, "dev.sh")], {
      encoding: "utf8",
      env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, HOME: dir, BRAID_ENV_FILE: join(dir, "env") },
    });
    assert.equal(result.status, 0, result.stderr);
    return existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const INSTALL = "pnpm --filter @repo/mobile run android";

test("com as portas padrao, so a do Auth vai para o aparelho, antes de instalar o app", () => {
  assert.deepEqual(dev("API_PORT=3001\nAUTH_PORT=3002\n"), ["adb reverse tcp:3002 tcp:3002", INSTALL]);
});

test("sem portas no .env.local, vale a padrao do Auth", () => {
  assert.deepEqual(dev("WEB_PORT=3000\n"), ["adb reverse tcp:3002 tcp:3002", INSTALL]);
});

test("numa worktree com outras portas, a 3002 do aparelho chega ao Auth dela, e a porta real tambem", () => {
  assert.deepEqual(dev("API_PORT=3101\nAUTH_PORT=3102\n"), ["adb reverse tcp:3002 tcp:3102", "adb reverse tcp:3102 tcp:3102", INSTALL]);
});

test("o app de debug procura o Auth na porta que o script encaminha, para o login e para a API", () => {
  const gradle = readFileSync(join(ROOT, "apps/mobile/app/build.gradle.kts"), "utf8");
  const debug = gradle.slice(gradle.indexOf("        debug {"), gradle.indexOf("        release {"));
  assert.deepEqual(debug.match(/http:\/\/localhost:\d+/g), ["http://localhost:3002"]);
  assert.doesNotMatch(gradle, /braid\.apiUrl/);
});
