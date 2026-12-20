// Roda o braid-deploy-wrapper.sh de verdade, com um repositorio de mentira no lugar do GitHub e um deploy-release.sh que so
// diz qual commit recebeu. O script usa /opt/braid; o teste reescreve o prefixo e a URL do remoto.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

describe("braid-deploy", () => {
  let root;
  const commits = {};

  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const deploy = (sha) => spawnSync("bash", [join(root, "braid-deploy"), sha], { env, encoding: "utf8" });

  before(() => {
    root = mkdtempSync(join(tmpdir(), "braid-deploy-"));
    const box = join(root, "opt/braid");
    const origin = join(root, "origin.git");
    const work = join(root, "work");
    mkdirSync(join(work, "ops/production"), { recursive: true });
    mkdirSync(box, { recursive: true });
    writeFileSync(join(box, "env.sh"), "");
    git(root, "init", "--quiet", "--bare", "-b", "main", origin);
    git(work, "init", "--quiet", "-b", "main");
    git(work, "remote", "add", "origin", origin);
    writeFileSync(join(work, "ops/production/deploy-release.sh"), 'echo "deploy $1"\n');
    const commit = (name) => {
      writeFileSync(join(work, "arquivo"), name);
      git(work, "add", "-A");
      git(work, "commit", "--quiet", "-m", name);
      commits[name] = git(work, "rev-parse", "HEAD");
    };
    commit("antigo");
    commit("atual");
    git(work, "checkout", "--quiet", "-b", "outra");
    commit("fora");
    git(work, "push", "--quiet", "origin", "main", "outra");
    git(root, "clone", "--quiet", origin, join(box, "src"));
    const script = readFileSync(join(HERE, "braid-deploy-wrapper.sh"), "utf8")
      .replaceAll("/opt/braid", box)
      .replaceAll("git@github.com:devamaral2/timeline_project.git", origin);
    writeFileSync(join(root, "braid-deploy"), script);
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  for (const name of ["atual", "antigo"]) {
    test(`commit ${name} da main e publicado`, () => {
      const run = deploy(commits[name]);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, new RegExp(`deploy ${commits[name]}`));
    });
  }

  test("commit que o clone tem mas nao esta na main e recusado antes do checkout", () => {
    const before = git(join(root, "opt/braid/src"), "rev-parse", "HEAD");
    const run = deploy(commits.fora);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /não está na main/);
    assert.doesNotMatch(run.stdout, /deploy /);
    assert.equal(git(join(root, "opt/braid/src"), "rev-parse", "HEAD"), before);
  });
});
