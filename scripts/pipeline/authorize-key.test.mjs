import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "vps-authorize-key.sh");
const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAI3TlLAmZ+jvnj/mRlC4oxg6SxSBbNxJEnt3vUnAv20 braid-pipeline@omarchy";
const OTHER = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOtherKeyOtherKeyOtherKeyOtherKeyOtherKeyOtherK actions";
const b64 = (text) => Buffer.from(text).toString("base64");

function setup(existing) {
  const dir = mkdtempSync(join(tmpdir(), "braid-auth-"));
  const entry = join(dir, "entry");
  writeFileSync(entry, "#!/bin/sh\n");
  chmodSync(entry, 0o755);
  if (existing !== undefined) writeFileSync(join(dir, "authorized_keys"), existing);
  return { dir, env: { ...process.env, SSH_DIR: dir, OWNER: "", FORCED_ENTRY: entry } };
}
const run = (key, env) => spawnSync("bash", [SCRIPT, b64(key)], { env, encoding: "utf8" });
const lines = (dir) => readFileSync(join(dir, "authorized_keys"), "utf8").split("\n").filter(Boolean);

test("acrescenta a chave com o comando forcado e restrict, e fecha o arquivo em 600", () => {
  const { dir, env } = setup(`restrict,command="x" ${OTHER}\n`);
  const result = run(KEY, env);
  assert.equal(result.status, 0, result.stderr);
  const all = lines(dir);
  assert.equal(all.length, 2);
  assert.equal(all[0], `restrict,command="x" ${OTHER}`);
  assert.equal(all[1], `restrict,command="${env.FORCED_ENTRY}" ${KEY}`);
  assert.equal(statSync(join(dir, "authorized_keys")).mode & 0o777, 0o600);
});

test("rodar duas vezes nao repete a chave", () => {
  const { dir, env } = setup("");
  run(KEY, env);
  const second = run(KEY, env);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /ja estava autorizada/);
  assert.equal(lines(dir).length, 1);
});

test("um arquivo sem quebra final nao junta a linha nova com a ultima", () => {
  const { dir, env } = setup(`restrict,command="x" ${OTHER}`);
  run(KEY, env);
  const all = lines(dir);
  assert.equal(all.length, 2);
  assert.equal(all[0], `restrict,command="x" ${OTHER}`);
});

test("recusa chave que nao e uma linha ssh-ed25519, com opcoes ou com quebra de linha", () => {
  for (const bad of ["ssh-rsa AAAAB3Nza user", `command="id" ${KEY}`, `${KEY}\nssh-ed25519 AAAA2 evil`, ""]) {
    const { dir, env } = setup("");
    const result = run(bad, env);
    assert.notEqual(result.status, 0, `aceitou: ${JSON.stringify(bad)}`);
    assert.equal(lines(dir).length, 0);
  }
});

test("sem o comando forcado instalado nao autoriza nada", () => {
  const { dir, env } = setup("");
  const result = run(KEY, { ...env, FORCED_ENTRY: join(dir, "nao-existe") });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /comando forcado/);
  assert.equal(lines(dir).length, 0);
});

test("o script do bootstrap e o da VPS tem sintaxe valida", () => {
  for (const name of ["vps-bootstrap.sh", "vps-authorize-key.sh"]) {
    execFileSync("bash", ["-n", join(dirname(SCRIPT), name)]);
  }
});
