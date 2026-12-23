// Roda o `secrets:env` de verdade com um `op` de mentira (testing/stubs.mjs) e um cofre `braid` de mentira.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { withFileAccess } from "../onepassword/access-file.mjs";
import { createLab } from "./testing/lab.mjs";

const NAMES = ["auth_dev", "api_dev", "worker_dev", "auth_prod", "api_prod", "worker_prod"];
const itemsOf = () =>
  Object.fromEntries(NAMES.map((name) => [`Service Account Auth Token: ${name}`, { username: `id-${name}`, credential: `ops_token-${name}` }]));

let lab;
let folder;
let devFile;
beforeEach(() => {
  lab = createLab({});
  lab.setItems(itemsOf());
  folder = mkdtempSync(join(tmpdir(), "secrets-env-"));
  devFile = join(folder, "90-secrets");
});
afterEach(() => {
  lab.close();
  rmSync(folder, { recursive: true, force: true });
});

const read = (file) => readFileSync(file, "utf8");
const run = (args = [], env = {}) => {
  const result = lab.envSetup(args, { BRAID_OP_ENV_FILE: devFile, ...env });
  // Nenhum token aparece na tela nem nos argumentos de um comando.
  assert.doesNotMatch(result.all + JSON.stringify(result.op.map((call) => call.args)), /ops_(token|tudo|outro)/);
  return result;
};

describe("secrets:env", () => {
  test("sem argumento, escreve os tres pares de desenvolvimento, legiveis so pelo dono", () => {
    const result = run();

    assert.equal(result.status, 0, result.all);
    for (const [prefix, name] of [["AUTH", "auth_dev"], ["API", "api_dev"], ["WORKER", "worker_dev"]]) {
      assert.match(read(devFile), new RegExp(`^export ${prefix}_OP_SERVICE_ACCOUNT_TOKEN='ops_token-${name}'$`, "m"));
      assert.match(read(devFile), new RegExp(`^export ${prefix}_OP_ENVIRONMENT_ID='id-${name}'$`, "m"));
    }
    assert.doesNotMatch(read(devFile), /_prod/);
    assert.equal(statSync(devFile).mode & 0o777, 0o600);
  });

  test("troca so os pares e guarda o resto do arquivo; repetir da no mesmo", () => {
    writeFileSync(devFile, "export OUTRA=1\nexport AUTH_OP_ENVIRONMENT_ID='velho'\n");
    run();
    const first = read(devFile);
    run();

    assert.match(first, /^export OUTRA=1$/m);
    assert.doesNotMatch(first, /velho/);
    assert.equal(read(devFile), first);
  });

  test("prod vai para um arquivo proprio e nunca para o de desenvolvimento", () => {
    const result = run(["prod"]);
    const prodFile = join(result.home, ".config", "braid", "1password.prod.env");

    assert.equal(result.status, 0, result.all);
    assert.match(read(prodFile), /ops_token-worker_prod/);
    assert.throws(() => read(devFile), { code: "ENOENT" });
    const refused = run(["prod", "--arquivo", devFile]);
    assert.equal(refused.status, 1, refused.all);
    assert.throws(() => read(devFile), { code: "ENOENT" });
  });

  test("com o token do braid_all, o `op` usa so ele; sem, pede a aprovacao no aplicativo", () => {
    const withToken = run([], { BRAID_OP_SERVICE_ACCOUNT_TOKEN: "ops_tudo", OP_SERVICE_ACCOUNT_TOKEN: "ops_outro" });
    const gets = (result) => result.op.filter((call) => call.args[0] === "item");

    assert.equal(withToken.status, 0, withToken.all);
    assert.ok(gets(withToken).every((call) => call.env.OP_SERVICE_ACCOUNT_TOKEN === "ops_tudo"));
    assert.doesNotMatch(read(devFile), /ops_tudo/);

    const withApp = lab.envSetup([], { BRAID_OP_ENV_FILE: devFile, OP_SERVICE_ACCOUNT_TOKEN: "ops_outro" });
    assert.ok(gets(withApp).every((call) => !("OP_SERVICE_ACCOUNT_TOKEN" in call.env)));
  });

  test("com um item faltando ou incompleto, nada e escrito", () => {
    const items = itemsOf();
    items["Service Account Auth Token: worker_dev"].username = "";
    lab.setItems(items);
    const result = run();

    assert.equal(result.status, 1);
    assert.match(result.stderr, /worker_dev/);
    assert.throws(() => read(devFile), { code: "ENOENT" });
  });

  test("o carregador le os pares do arquivo, sem passar por cima do ambiente", () => {
    mkdirSync(dirname(devFile), { recursive: true });
    run();

    const env = withFileAccess({ BRAID_OP_ENV_FILE: devFile, AUTH_OP_ENVIRONMENT_ID: "do-ambiente", PATH: "/bin" });

    assert.equal(env.AUTH_OP_ENVIRONMENT_ID, "do-ambiente");
    assert.equal(env.API_OP_SERVICE_ACCOUNT_TOKEN, "ops_token-api_dev");
    assert.equal(env.PATH, "/bin");
    assert.deepEqual(withFileAccess({ BRAID_OP_ENV_FILE: join(folder, "nao-existe") }), { BRAID_OP_ENV_FILE: join(folder, "nao-existe") });
  });
});
