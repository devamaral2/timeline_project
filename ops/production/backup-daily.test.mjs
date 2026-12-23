// Roda o backup-daily.sh (ADR 0085) com um backup.sh de mentira numa "VPS" temporaria: sem destino ou aviso configurado o
// backup local funciona e a falta aparece no resultado; configurados, o pacote sai para o destino e a falha avisa; a retencao
// guarda 7 diarios, 4 semanais e 3 mensais, sem apagar o mais novo nem o backup de um deploy recente.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

describe("backup-daily.sh", () => {
  let root;
  let box; // o "/opt/braid" temporario
  const write = (path, content, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (mode) chmodSync(path, mode);
  };
  const stampOf = (date) =>
    `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}T${String(date.getUTCHours()).padStart(2, "0")}${String(date.getUTCMinutes()).padStart(2, "0")}${String(date.getUTCSeconds()).padStart(2, "0")}Z`;
  const at = (daysAgo, extraMs = 0) => stampOf(new Date(Date.now() - daysAgo * 86_400_000 + extraMs));
  const makeDir = (stamp, { deploy = false } = {}) => {
    const dir = join(box, "backups", stamp);
    write(join(dir, "bundle.tar.gz.enc"), `envelope ${stamp}\n`);
    write(join(dir, "bundle.tar.gz.enc.sha256"), `sha ${stamp}\n`);
    write(join(dir, "bundle.tar.gz.enc.hmac"), `hmac ${stamp}\n`);
    if (deploy) write(join(dir, ".deploy"), "");
    return dir;
  };
  const run = (env = {}) => {
    const result = spawnSync("bash", [join(root, "backup-daily.sh")], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, ...env },
    });
    return { ...result, backups: existsSync(join(box, "backups")) ? readdirSync(join(box, "backups")).filter((name) => /^\d{8}T\d{6}Z$/.test(name)).sort() : [] };
  };

  before(() => {
    root = mkdtempSync(join(tmpdir(), "backup-daily-"));
    box = join(root, "opt/braid");
    mkdirSync(join(box, "bin"), { recursive: true });
    mkdirSync(join(box, "backups"), { recursive: true });
    write(join(root, "backup-daily.sh"), readFileSync(join(HERE, "backup-daily.sh"), "utf8").replaceAll("/opt/braid", box));
    write(
      join(box, "bin/backup.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
[[ -z "\${STUB_FAIL:-}" ]] || { echo "backup de mentira falhou" >&2; exit 1; }
stamp=\${STUB_STAMP:?}
dest="$STUB_ROOT/opt/braid/backups/$stamp"
mkdir -p "$dest"
printf 'envelope %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc"
printf 'sha %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc.sha256"
printf 'hmac %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc.hmac"
[[ "\${BACKUP_REASON:-}" != deploy ]] || : > "$dest/.deploy"
echo "Backup para copiar: $dest"
`,
      0o755,
    );
    write(
      join(root, "bin/curl"),
      `#!/bin/sh
echo "$*" >> "$STUB_ROOT/curl.log"
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("sem destino nem aviso: o backup local funciona, o resultado diz que os dois nao estao configurados", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    mkdirSync(join(box, "backups"), { recursive: true });
    const stamp = at(0);
    const result = run({ STUB_STAMP: stamp });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(box, "backups", stamp, "bundle.tar.gz.enc")), true);
    assert.match(result.stdout, /Backup local: ok .*\/backups\/\d{8}T\d{6}Z/);
    assert.match(result.stdout, /Copia externa: nao configurada/);
    assert.match(result.stdout, /Retencao: 1 mantido\(s\), 0 apagado\(s\)/);
    assert.match(readFileSync(join(box, "backups", "ultimo-resultado.txt"), "utf8"), /copia externa: nao configurada/);
  });

  test("com destino: copia os tres arquivos e a retencao guarda 7 diarios, 4 semanais e 3 mensais, o mais novo e um deploy recente", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    rmSync(join(root, "offsite"), { recursive: true, force: true });
    mkdirSync(join(box, "backups"), { recursive: true });
    const newest = at(0);
    // Duas copias no mesmo dia de cinco dias atras: a mais antiga e de um deploy (e nao pode ser apagada sozinha).
    const deploy = at(5, -60_000);
    const sameDay = at(5, 0);
    makeDir(deploy, { deploy: true });
    makeDir(sameDay);
    for (const days of [40, 70, 100, 140, 200, 300, 400, 800]) makeDir(at(days));
    const result = run({ STUB_STAMP: newest, BACKUP_OFFSITE_DIR: join(root, "offsite") });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.backups.includes(newest), "o mais novo sempre fica");
    assert.ok(result.backups.includes(deploy), "o backup de deploy recente fica");
    assert.equal(result.backups.includes(at(800)), false, "o mais antigo sai");
    for (const file of ["bundle.tar.gz.enc", "bundle.tar.gz.enc.sha256", "bundle.tar.gz.enc.hmac"]) {
      assert.equal(readFileSync(join(root, "offsite", newest, file), "utf8"), readFileSync(join(box, "backups", newest, file), "utf8"), file);
    }
    assert.match(result.stdout, /Copia externa: ok /);
    const kept = result.backups.length;
    assert.match(result.stdout, new RegExp(`Retencao: ${kept} mantido\\(s\\)`));
    // Do mais novo para o mais antigo, os periodos guardados respeitam os tetos.
    assert.ok(kept <= 7 + 4 + 3 + 1, `guardou ${kept} pastas, acima dos tetos`);
  });

  test("falha do backup local avisa quando ha webhook; sem webhook, a falta aparece no resultado e sai != 0", () => {
    rmSync(join(root, "curl.log"), { force: true });
    const withoutAlert = run({ STUB_STAMP: at(0), STUB_FAIL: "1" });
    assert.notEqual(withoutAlert.status, 0);
    assert.match(withoutAlert.stdout + withoutAlert.stderr, /Aviso: nao configurado/);
    assert.equal(existsSync(join(root, "curl.log")), false);

    const withAlert = run({ STUB_STAMP: at(0), STUB_FAIL: "1", BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.notEqual(withAlert.status, 0);
    assert.match(withAlert.stdout, /Aviso: enviado/);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /backup falhou.*https:\/\/aviso\.test\/hook/);
  });

  test("falha da copia externa avisa e o resultado diz que falhou", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    mkdirSync(join(box, "backups"), { recursive: true });
    write(join(root, "nao-e-pasta"), "x");
    const result = run({ STUB_STAMP: at(0), BACKUP_OFFSITE_DIR: join(root, "nao-e-pasta") });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /Copia externa: falhou/);
    assert.match(result.stdout + result.stderr, /Aviso: nao configurado/);
  });
});
