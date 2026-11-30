import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { releaseReason, requestRelease, stateFiles, syncClone } from "./android-release.mjs";
import { unitToStart } from "./pr-cleanup.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

function commit(dir, file) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), `${Math.random()}\n`);
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", file);
  return git(dir, "rev-parse", "HEAD");
}

function withRepo(run) {
  const root = mkdtempSync(join(tmpdir(), "braid-android-"));
  const origin = join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  try {
    run(origin, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("releases only when the app changed since the last published commit", () => {
  withRepo((repo) => {
    const published = commit(repo, "apps/mobile/a.kt");
    const web = commit(repo, "apps/web/a.ts");
    assert.match(releaseReason(repo, "", web), /ainda nao ha APK/);
    assert.equal(releaseReason(repo, published, web), undefined);
    const contracts = commit(repo, "packages/contracts/a.ts");
    assert.match(releaseReason(repo, published, contracts), /o app mudou/);
    assert.match(releaseReason(repo, "0".repeat(40), contracts), /nao existe mais/);
  });
});

test("keeps its own clone on origin/main and leaves any other folder alone", () => {
  withRepo((origin, root) => {
    commit(origin, "apps/mobile/a.kt");
    const clone = join(root, "clones/release");
    syncClone(clone, origin);
    writeFileSync(join(clone, "apps/mobile/a.kt"), "sujo\n");
    const latest = commit(origin, "apps/mobile/a.kt");
    assert.equal(syncClone(clone, origin), latest);
    assert.equal(git(clone, "status", "--porcelain"), "");

    const other = join(root, "outra");
    mkdirSync(other);
    writeFileSync(join(other, "meu.txt"), "x");
    assert.throws(() => syncClone(other, origin), /nao e o clone deste script/);
    assert.ok(existsSync(join(other, "meu.txt")));
  });
});

test("queues a settle into the service, or publishes here when it is missing", () => {
  withRepo((repo) => {
    const { request } = stateFiles(repo);
    const started = [];
    assert.equal(
      requestRelease(repo, () => started.push("servico")),
      "servico",
    );
    assert.deepEqual(started, ["servico"]);
    assert.match(readFileSync(request, "utf8"), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(
      requestRelease(repo, () => {
        throw new Error("unit nao instalada");
      }),
      "aqui",
    );
  });
});

test("starts the follow-up unit only after a real removal by the timer", () => {
  const unit = "braid-android-release.service";
  assert.equal(unitToStart({ removed: 1, dryRun: false, unit }), unit);
  assert.equal(unitToStart({ removed: 0, dryRun: false, unit }), undefined);
  assert.equal(unitToStart({ removed: 1, dryRun: true, unit }), undefined);
  assert.equal(unitToStart({ removed: 1, dryRun: false, unit: undefined }), undefined);
});
