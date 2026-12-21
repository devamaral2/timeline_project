import test from "node:test";
import assert from "node:assert/strict";
import { childEnv } from "./child-env.mjs";

const loaded = { OP_SERVICE_ACCOUNT_TOKEN: "token", OP_ENVIRONMENT_ID: "env-id", AUTH_SERVICE_URL: "http://auth" };

test("com scope, o filho nao recebe o token da Service Account", () => {
  const env = childEnv(loaded, "api-runtime");
  assert.equal("OP_SERVICE_ACCOUNT_TOKEN" in env, false);
  assert.equal(env.AUTH_SERVICE_URL, "http://auth");
  assert.equal(env.OP_ENVIRONMENT_ID, "env-id");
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
    process.env.ONEPASSWORD_SCOPE = "mcp-runtime";
    assert.equal("OP_SERVICE_ACCOUNT_TOKEN" in childEnv(loaded), false);
    delete process.env.ONEPASSWORD_SCOPE;
    assert.equal(childEnv(loaded).OP_SERVICE_ACCOUNT_TOKEN, "token");
  } finally {
    if (before === undefined) delete process.env.ONEPASSWORD_SCOPE;
    else process.env.ONEPASSWORD_SCOPE = before;
  }
});
