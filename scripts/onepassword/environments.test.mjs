// Fixa a lista fechada da #430 (sem conjunto em transicao desde a #461): acrescentar, tirar ou trocar uma variavel passa por aqui.
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import * as lists from "./environments.mjs";
import { readEnvKeys, scopeKeys, scopeNames } from "./loader.mjs";

const { ENVIRONMENTS, IN_TRANSITION, LOCAL_SECRET_NAMES, READABLE_NAMES, VERSIONED_NAMES } = lists;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const API = ["VAULT_PUBLIC_KEY", "FREE_MODEL", "FREE_REQUEST_LIMIT"];
const WORKER = ["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL", "FREE_REQUEST_LIMIT"];

test("a lista fechada, por Environment", () => {
  assert.deepEqual(ENVIRONMENTS, {
    auth_prod: ["AUTH_KEY_ENCRYPTION_KEY"],
    auth_dev: ["AUTH_KEY_ENCRYPTION_KEY", "ADMIN_PASSWORD"],
    api_prod: API,
    api_dev: API,
    worker_prod: WORKER,
    worker_dev: WORKER,
    transcriber_prod: ["TRANSCRIBER_DEVICE_KEY", "HF_TOKEN"],
    pipeline_prod: ["DEPLOY_REPORT_DEVICE_KEY"],
  });
});

test("a lista e fechada: nao existe mais conjunto em transicao nem mecanismo para ele (#461)", () => {
  assert.equal(IN_TRANSITION, undefined);
  assert.equal(readFileSync(join(HERE, "environments.mjs"), "utf8").includes("IN_TRANSITION"), false);
  assert.equal(readFileSync(join(HERE, "loader.mjs"), "utf8").includes("IN_TRANSITION"), false);
});

test("enderecos e ajustes do transcritor e do pipeline sao configuracao, nunca lida do 1Password (#459)", () => {
  for (const name of [
    "TRANSCRIBER_API_URL", "DEPLOY_REPORT_API_URL", "TRANSCRIBER_MAX_DURATION_HOURS", "TRANSCRIBER_MAX_AUDIO_MB",
    "TRANSCRIBER_CACHE_DIR", "TRANSCRIBER_CACHE_DAYS", "TRANSCRIBER_POLL_SECONDS",
  ]) {
    assert.ok(VERSIONED_NAMES.includes(name), name);
    assert.ok(!READABLE_NAMES.has(name), name);
  }
});

test("o carregador le do 1Password exatamente a lista fechada, e nenhum nome versionado esta nela", () => {
  const closed = Object.values(ENVIRONMENTS).flat();
  assert.deepEqual([...READABLE_NAMES].sort(), [...new Set(closed)].sort());
  assert.deepEqual(VERSIONED_NAMES.filter((name) => READABLE_NAMES.has(name)), []);
});

test("nenhum scope pede ao 1Password um nome fora das duas listas", () => {
  for (const scope of scopeNames()) {
    const { required, optional } = scopeKeys(scope);
    assert.deepEqual([...required, ...optional].filter((name) => !READABLE_NAMES.has(name)), [], scope);
  }
});

test("toda variavel do .env.example e segredo de uma das listas, configuracao versionada ou segredo so da maquina", () => {
  assert.deepEqual(
    readEnvKeys().filter((name) => !READABLE_NAMES.has(name) && !VERSIONED_NAMES.includes(name) && !LOCAL_SECRET_NAMES.includes(name)),
    [],
  );
});

test("o segredo so da maquina nao e do 1Password, nao e versionado e nenhum manifesto de producao o define", () => {
  assert.deepEqual(LOCAL_SECRET_NAMES, ["BRAID_OWNER_ACCESS_KEY"]);
  for (const name of LOCAL_SECRET_NAMES) {
    assert.ok(!READABLE_NAMES.has(name), name);
    assert.ok(!VERSIONED_NAMES.includes(name), name);
    for (const file of ["ops/production/apps.template.yaml", "ops/production/box-controller.yaml"]) {
      assert.ok(!readFileSync(join(ROOT, file), "utf8").includes(name), `${file}: ${name}`);
    }
  }
});

// O teste da lista cobre tudo o que os servicos leem (#461): cada nome que um manifesto de producao define, que o .env.example traz ou
// que um Environment tem esta em UM so lugar: segredo da lista, configuracao versionada ou nome so de desenvolvimento.
const manifestNames = () =>
  [...readFileSync(join(ROOT, "ops/production/apps.template.yaml"), "utf8").matchAll(/- \{name: ([A-Z][A-Z0-9_]*), value:/g)].map((match) => match[1]);

test("nenhuma variavel de um manifesto de producao e segredo da lista: o que o manifesto traz nao vem do 1Password", () => {
  assert.deepEqual(manifestNames().filter((name) => READABLE_NAMES.has(name)), []);
});

test("a chave do vault e a do modelo nao ficam no manifesto", () => {
  const names = new Set(manifestNames());
  for (const name of ["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_MODEL", "FREE_VISION_MODEL", "FREE_REQUEST_LIMIT", "AUTH_KEY_ENCRYPTION_KEY"]) {
    assert.ok(!names.has(name), name);
  }
});

test("a API tem o proprio Environment, sem segredo do worker; em comum so o modelo e o limite, que os dois leem", () => {
  for (const name of ["VAULT_PRIVATE_KEY", "FREE_MODEL_API_KEY", "FREE_VISION_MODEL"]) assert.ok(!ENVIRONMENTS.api_prod.includes(name), name);
  assert.ok(!ENVIRONMENTS.worker_prod.includes("VAULT_PUBLIC_KEY"), "o worker nao le a publica");
  assert.deepEqual(ENVIRONMENTS.api_prod.filter((name) => ENVIRONMENTS.worker_prod.includes(name)), lists.SHARED_NAMES);
});

test("um valor em comum diferente, ou que so um dos dois tem, e apontado pelo nome", () => {
  const api = new Map([["FREE_MODEL", "m"], ["FREE_REQUEST_LIMIT", "20"]]);
  assert.deepEqual(lists.divergentShared(api, new Map([["FREE_MODEL", "m "], ["FREE_REQUEST_LIMIT", "20"]])), []);
  assert.deepEqual(lists.divergentShared(api, new Map([["FREE_MODEL", "outro"]])), ["FREE_MODEL", "FREE_REQUEST_LIMIT"]);
  assert.deepEqual(lists.divergentShared(new Map(), new Map()), []);
});

test("nenhum nome removido da lista (a transicao inteira) volta a ser lido do 1Password", () => {
  const removed = ["AGENT_CONFIG_OWNER_USER_ID", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "DATABASE_URL", "AUTH_DATABASE_URL", "AUTH_TEST_DATABASE_URL"];
  assert.deepEqual(removed.filter((name) => READABLE_NAMES.has(name)), []);
  // Fora o dono da maquina (#431), que e um id e nao um segredo, nenhum nome removido e configuracao versionada.
  assert.deepEqual(removed.filter((name) => VERSIONED_NAMES.includes(name)), []);
});
