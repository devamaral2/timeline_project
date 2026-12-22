import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { childEnv } from "./child-env.mjs";

const loaded = { OP_SERVICE_ACCOUNT_TOKEN: "token", OP_ENVIRONMENT_ID: "env-id", AUTH_SERVICE_URL: "http://auth" };

test("com scope, o filho nao recebe nenhum par de acesso, de nenhum prefixo", () => {
  const env = childEnv({ ...loaded, AUTH_OP_SERVICE_ACCOUNT_TOKEN: "t", WORKER_OP_ENVIRONMENT_ID: "i" }, "api-runtime");
  assert.deepEqual(env, { AUTH_SERVICE_URL: "http://auth" });
});

test("sem scope, o token continua para os carregadores aninhados", () => {
  assert.equal(childEnv(loaded, undefined).OP_SERVICE_ACCOUNT_TOKEN, "token");
  assert.equal(childEnv(loaded, "").OP_SERVICE_ACCOUNT_TOKEN, "token");
});

test("nao altera o ambiente recebido", () => {
  childEnv(loaded, "api-runtime");
  assert.equal(loaded.OP_SERVICE_ACCOUNT_TOKEN, "token");
});

test("o scope padrao vem do ambiente do proprio processo", () => {
  const before = process.env.ONEPASSWORD_SCOPE;
  try {
    process.env.ONEPASSWORD_SCOPE = "worker-runtime";
    assert.equal("OP_SERVICE_ACCOUNT_TOKEN" in childEnv(loaded), false);
    delete process.env.ONEPASSWORD_SCOPE;
    assert.equal(childEnv(loaded).OP_SERVICE_ACCOUNT_TOKEN, "token");
  } finally {
    if (before === undefined) delete process.env.ONEPASSWORD_SCOPE;
    else process.env.ONEPASSWORD_SCOPE = before;
  }
});

// O carregador e o processo 1 dos containers (#453). Quando o app morre por um sinal (o OOM manda SIGKILL), o carregador tem de
// sair com erro tambem: senao o Kubernetes mostra o container como "Completed", codigo 0.
const exitWith = (code, signal) =>
  spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { exitLike } from ${JSON.stringify(new URL("./child-env.mjs", import.meta.url).href)};
       process.on("SIGTERM", () => {}); process.on("SIGINT", () => {});
       exitLike(${JSON.stringify(code)}, ${JSON.stringify(signal)});`,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );

test("the loader exits the way the app exited: same code, or the same signal even while it still listens to it", () => {
  assert.equal(exitWith(0, null).status, 0);
  assert.equal(exitWith(7, null).status, 7);
  assert.equal(exitWith(null, "SIGTERM").signal, "SIGTERM");
  assert.equal(exitWith(null, "SIGKILL").signal, "SIGKILL");
});
