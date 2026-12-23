// O `release.sh` confere, antes de gastar um build, se o endereco da API do app e mesmo o gateway Auth (#545: em producao o
// auth deixou de servir o `/openapi.json`, que era a marca usada). Roda o script de verdade, com um `curl` que responde pelo
// caminho pedido; o Android SDK vazio para o script logo depois da conferencia.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");

/** As respostas por caminho de cada tipo de endereco, como o servidor de verdade as da. */
const HOSTS = {
  "auth de producao": { "/.well-known/jwks.json": "200", "/openapi.json": "404" },
  "API interna": { "/.well-known/jwks.json": "401", "/openapi.json": "401" },
  "nome que o auth recusa": { "/.well-known/jwks.json": "421", "/openapi.json": "421" },
};

function release(answers) {
  const dir = mkdtempSync(join(tmpdir(), "braid-release-"));
  try {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "sdk/build-tools"), { recursive: true });
    const cases = Object.entries(answers).map(([path, status]) => `  *${path}) printf ${status} ;;`).join("\n");
    writeFileSync(join(dir, "bin/curl"), `#!/bin/bash\ncase "\${@: -1}" in\n${cases}\n  *) printf 000 ;;\nesac\n`);
    chmodSync(join(dir, "bin/curl"), 0o755);
    writeFileSync(join(dir, "keystore.jks"), "");
    const result = spawnSync("bash", [join(ROOT, "scripts/mobile/release.sh"), "--skip-tests"], {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        HOME: dir,
        ANDROID_HOME: join(dir, "sdk"),
        BRAID_MOBILE_RELEASE_ENV: join(dir, "release.env"),
        MOBILE_KEYSTORE_PATH: join(dir, "keystore.jks"),
        MOBILE_KEYSTORE_PASSWORD: "x",
        MOBILE_KEY_ALIAS: "x",
        MOBILE_KEY_PASSWORD: "x",
        MOBILE_API_BASE_URL: "https://auth.example.test",
        MOBILE_AUTH_BASE_URL: "https://auth.example.test",
      },
    });
    return `${result.stdout}${result.stderr}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("o gateway de producao passa na conferencia, sem aviso", () => {
  const output = release(HOSTS["auth de producao"]);
  assert.match(output, /build-tools/, "o script tem de seguir ate a etapa do Android SDK");
  assert.doesNotMatch(output, /nao conferi|não conferi|interna|recusa/i);
});

test("a API interna e recusada antes do build", () => {
  const output = release(HOSTS["API interna"]);
  assert.match(output, /API interna/);
  assert.doesNotMatch(output, /build-tools/);
});

test("um nome que o auth nao atende e recusado antes do build", () => {
  const output = release(HOSTS["nome que o auth recusa"]);
  assert.match(output, /AUTH_PUBLIC_HOSTS/);
  assert.doesNotMatch(output, /build-tools/);
});
