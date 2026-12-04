import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "auto-version.sh");
const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
  }).trim();

function write(dir, file, content) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
}
const pkg = (version) => `{\n  "name": "@repo/mobile",\n  "version": "${version}"\n}\n`;
function commit(dir, file, content = `${Math.random()}\n`) {
  write(dir, file, content);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", file);
}
const version = (dir) => execFileSync("bash", [SCRIPT], { cwd: dir, encoding: "utf8" }).trim();

function withRepo(run) {
  const dir = mkdtempSync(join(tmpdir(), "braid-version-"));
  git(dir, "init", "-q", "-b", "main");
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("sem commits do app depois da base, a versão é a do arquivo", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/web/a.ts");
    assert.equal(version(dir), "0.1.13");
  });
});

test("cada commit do app depois da base sobe o patch; o resto do monorepo não", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/mobile/a.kt");
    commit(dir, "packages/contracts/a.ts");
    commit(dir, "apps/web/a.ts");
    commit(dir, "packages/theme/a.ts");
    assert.equal(version(dir), "0.1.16");
  });
});

test("um release manual commitado zera a contagem", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/mobile/a.kt");
    commit(dir, "apps/mobile/package.json", pkg("0.1.20"));
    assert.equal(version(dir), "0.1.20");
    commit(dir, "packages/timeline/a.ts");
    assert.equal(version(dir), "0.1.21");
  });
});

test("bump manual ainda sem commit vale como está, sem somar de novo", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/mobile/a.kt");
    write(dir, "apps/mobile/package.json", pkg("0.1.14"));
    assert.equal(version(dir), "0.1.14");
  });
});

test("versão fora de X.Y.Z passa direto, para o release.sh recusar o bump", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13-beta"));
    commit(dir, "apps/mobile/a.kt");
    assert.equal(version(dir), "0.1.13-beta");
  });
});

test("mexer em outro campo do package.json não apaga a soma dos commits", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/mobile/a.kt");
    write(dir, "apps/mobile/package.json", pkg("0.1.13").replace('"@repo/mobile"', '"@repo/outro"'));
    assert.equal(version(dir), "0.1.14");
  });
});

const run = (dir) => spawnSync("bash", [SCRIPT], { cwd: dir, encoding: "utf8" });

test("sem histórico completo, avisa no stderr em vez de repetir a versão em silêncio", () => {
  withRepo((origin) => {
    commit(origin, "apps/mobile/package.json", pkg("0.1.13"));
    commit(origin, "apps/mobile/a.kt");
    commit(origin, "apps/mobile/b.kt");
    const clone = `${origin}-raso`;
    try {
      execFileSync("git", ["clone", "-q", "--depth", "1", `file://${origin}`, clone]);
      const result = run(clone);
      assert.equal(result.stdout.trim(), "0.1.13");
      assert.match(result.stderr, /histórico git completo/);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});

test("clone completo não emite aviso", () => {
  withRepo((dir) => {
    commit(dir, "apps/mobile/package.json", pkg("0.1.13"));
    commit(dir, "apps/mobile/a.kt");
    const result = run(dir);
    assert.equal(result.stdout.trim(), "0.1.14");
    assert.equal(result.stderr, "");
  });
});
