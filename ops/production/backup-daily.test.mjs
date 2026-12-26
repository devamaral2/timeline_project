// Roda o backup-daily.sh (ADR 0085) com um backup.sh de mentira numa "VPS" temporaria: sem destino ou aviso configurado o
// backup local funciona e a falta aparece no resultado; configurados, o pacote sai para o destino e a falha avisa; a retencao
// guarda 7 diarios, 4 semanais e 3 mensais, sem apagar o mais novo, o backup de um deploy recente nem copia que ela nao fez.
// O relogio da retencao e fixo (BACKUP_NOW_EPOCH): quarta-feira, 23/12/2026, 12:00 UTC.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);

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
  /** O carimbo de `daysAgo` dias antes do relogio fixo, na hora dada (UTC). */
  const at = (daysAgo, hour = 3, minute = 30) => {
    const date = new Date(NOW - daysAgo * 86_400_000);
    date.setUTCHours(hour, minute, 0, 0);
    return stampOf(date);
  };
  const makeDir = (stamp, { deploy = false, signed = true } = {}) => {
    const dir = join(box, "backups", stamp);
    write(join(dir, "bundle.tar.gz.enc"), `envelope ${stamp}\n`);
    write(join(dir, "bundle.tar.gz.enc.sha256"), `sha ${stamp}\n`);
    if (signed) write(join(dir, "bundle.tar.gz.enc.hmac"), `hmac ${stamp}\n`);
    if (deploy) write(join(dir, ".deploy"), "");
    return dir;
  };
  const reset = () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    rmSync(join(root, "offsite"), { recursive: true, force: true });
    rmSync(join(root, "curl.log"), { force: true });
    mkdirSync(join(box, "backups"), { recursive: true });
    // O destino de fora e uma pasta montada: ja existe quando a rotina chega.
    mkdirSync(join(root, "offsite"), { recursive: true });
  };
  const stamps = (name = "backups") => readdirSync(join(box, name)).filter((entry) => /^\d{8}T\d{6}Z$/.test(entry)).sort();
  const run = (env = {}) => {
    const result = spawnSync("bash", [join(root, "backup-daily.sh")], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, BACKUP_NOW_EPOCH: String(NOW / 1000), ...env },
    });
    return { ...result, backups: stamps(), text: result.stdout + result.stderr, saved: existsSync(join(box, "backups/ultimo-resultado.txt")) ? readFileSync(join(box, "backups/ultimo-resultado.txt"), "utf8") : "" };
  };
  /** Cria um backup por dia nos `days` dias, mais antigos para dentro, e devolve os carimbos (do mais novo ao mais antigo). */
  const everyDay = (days) => Array.from({ length: days }, (_, day) => at(day)).map((stamp) => (makeDir(stamp), stamp));

  before(() => {
    root = mkdtempSync(join(tmpdir(), "backup-daily-"));
    box = join(root, "opt/braid");
    mkdirSync(join(box, "backups"), { recursive: true });
    write(join(root, "backup-daily.sh"), readFileSync(join(HERE, "backup-daily.sh"), "utf8").replaceAll("/opt/braid", box));
    write(
      join(root, "backup.sh"),
      `#!/usr/bin/env bash
set -euo pipefail
[[ -z "\${STUB_FAIL:-}" ]] || { echo "backup de mentira falhou" >&2; exit 1; }
stamp=\${STUB_STAMP:?}
dest="$STUB_ROOT/opt/braid/backups/$stamp"
mkdir -p "$dest"
printf 'envelope %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc"
printf 'sha %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc.sha256"
[[ -n "\${STUB_UNSIGNED:-}" ]] || printf 'hmac %s\\n' "$stamp" > "$dest/bundle.tar.gz.enc.hmac"
[[ "\${BACKUP_REASON:-}" != deploy ]] || : > "$dest/.deploy"
echo "Backup para copiar: $dest"
`,
      0o755,
    );
    write(join(root, "bin/curl"), `#!/bin/sh\necho "$*" >> "$STUB_ROOT/curl.log"\n[ -z "$STUB_CURL_FAIL" ] || exit 22\nexit 0\n`, 0o755);
    // Um disco de fora que aceita a copia e a corta: o `cp` termina bem e o arquivo que chegou nao e o que saiu.
    write(join(root, "faulty/cp"), `#!/bin/sh\n/bin/cp "$@"\nfor last; do :; done\ncase "$last" in *.hmac) : > "$last" ;; esac\n`, 0o755);
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("sem destino nem aviso: o backup local funciona, e o resultado do dia diz que os dois nao estao configurados", () => {
    reset();
    const stamp = at(0);
    const result = run({ STUB_STAMP: stamp });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(box, "backups", stamp, "bundle.tar.gz.enc")), true);
    assert.match(result.stdout, /Backup local: ok .*\/backups\/\d{8}T\d{6}Z/);
    assert.match(result.stdout, /Copia externa: nao configurada/);
    assert.match(result.stdout, /Retencao: 1 mantido\(s\), 0 apagado\(s\)/);
    assert.match(result.saved, /Backup local: ok .*copia externa nao configurada \(BACKUP_OFFSITE_DIR.*aviso nao configurado \(BACKUP_ALERT_WEBHOOK/);
  });

  test("com destino e aviso configurados o resultado diz isso, e o pacote chega inteiro ao destino", () => {
    reset();
    const stamp = at(0);
    const result = run({ STUB_STAMP: stamp, BACKUP_OFFSITE_DIR: join(root, "offsite"), BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.equal(result.status, 0, result.stderr);
    for (const file of ["bundle.tar.gz.enc", "bundle.tar.gz.enc.sha256", "bundle.tar.gz.enc.hmac"]) {
      assert.equal(readFileSync(join(root, "offsite", stamp, file), "utf8"), readFileSync(join(box, "backups", stamp, file), "utf8"), file);
    }
    assert.match(result.stdout, /Copia externa: ok /);
    assert.match(result.saved, /copia externa em .*offsite; aviso configurado/);
    assert.equal(existsSync(join(root, "curl.log")), false, "sem falha, ninguem e avisado");
  });

  test("retencao: 7 diarios (os 7 dias mais recentes que tem backup), e dentro de um mesmo dia so o mais novo", () => {
    reset();
    everyDay(12); // 23/12 a 12/12, as 03:30
    makeDir(at(3, 15, 0)); // o mais novo do dia 20/12; o das 03:30 passa a ser o mais velho do dia
    const result = run({ STUB_STAMP: at(0, 12, 0) });
    assert.equal(result.status, 0, result.stderr);
    // Dias 23 a 17 (7 dias, o mais novo de cada) e o dia 13, o mais novo da semana 50. Saem o das 03:30 de hoje e do dia 20, e os dias 16, 15, 14 e 12.
    assert.deepEqual(result.backups, ["20261213T033000Z", "20261217T033000Z", "20261218T033000Z", "20261219T033000Z", "20261220T150000Z", "20261221T033000Z", "20261222T033000Z", "20261223T120000Z"]);
  });

  test("retencao: 4 semanais e 3 mensais, de uma pasta por dia durante oito semanas", () => {
    reset();
    everyDay(56);
    const result = run({ STUB_STAMP: at(0, 12, 0) });
    assert.equal(result.status, 0, result.stderr);
    // Os 7 dias de 17 a 23/12; o domingo das semanas 50 e 49 (13 e 6/12; o de 20/12 ja esta nos diarios); o ultimo dia de novembro e o de outubro.
    assert.deepEqual(result.backups, ["20261031T033000Z", "20261130T033000Z", "20261206T033000Z", "20261213T033000Z", "20261217T033000Z", "20261218T033000Z", "20261219T033000Z", "20261220T033000Z", "20261221T033000Z", "20261222T033000Z", "20261223T120000Z"]);
  });

  test("retencao: um backup de deploy de ate 7 dias fica mesmo sendo o mais velho do dia; um de 10 dias nao", () => {
    reset();
    everyDay(14);
    makeDir(at(4, 1, 0), { deploy: true }); // 19/12, mais velho que o das 03:30: so o .deploy o guarda
    makeDir(at(10, 1, 0), { deploy: true }); // 13/12: o deploy ja passou de 7 dias
    const result = run({ STUB_STAMP: at(0, 12, 0) });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.backups.includes(at(4, 1, 0)), "o deploy recente fica");
    assert.equal(result.backups.includes(at(10, 1, 0)), false, "o deploy de 10 dias entra na regra comum e sai");
  });

  test("retencao: so as pastas que a rotina assinou entram na conta; copias antigas e o que nao e carimbo ficam como estao", () => {
    reset();
    everyDay(12);
    // Copias de antes da assinatura (de datas que a regra comum apagaria), e arquivos e pastas que nao sao de carimbo.
    makeDir("20240101T000000Z", { signed: false });
    makeDir("20240102T000000Z", { signed: false });
    write(join(box, "backups/restaurar/bundle.tar.gz.enc"), "x");
    write(join(box, "backups/notas.txt"), "x");
    const result = run({ STUB_STAMP: at(0, 12, 0) });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.backups, ["20240101T000000Z", "20240102T000000Z", "20261213T033000Z", "20261217T033000Z", "20261218T033000Z", "20261219T033000Z", "20261220T033000Z", "20261221T033000Z", "20261222T033000Z", "20261223T120000Z"]);
    assert.equal(existsSync(join(box, "backups/20240101T000000Z/bundle.tar.gz.enc")), true);
    assert.equal(existsSync(join(box, "backups/restaurar/bundle.tar.gz.enc")), true);
    assert.equal(existsSync(join(box, "backups/notas.txt")), true);
    assert.match(result.stdout, /Retencao: 8 mantido\(s\), 5 apagado\(s\)/);
  });

  test("retencao: o mais novo de todos nunca sai, mesmo com muitos backups mais velhos", () => {
    reset();
    everyDay(70);
    const newest = at(0, 12, 0);
    const result = run({ STUB_STAMP: newest });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.backups.at(-1), newest);
  });

  test("falha do backup local avisa quando ha webhook; sem webhook, a falta aparece no resultado e sai != 0", () => {
    reset();
    const withoutAlert = run({ STUB_STAMP: at(0), STUB_FAIL: "1" });
    assert.notEqual(withoutAlert.status, 0);
    assert.match(withoutAlert.text, /Aviso: nao configurado/);
    assert.match(withoutAlert.saved, /Backup local: falhou.*aviso nao configurado/);
    assert.equal(existsSync(join(root, "curl.log")), false);

    const withAlert = run({ STUB_STAMP: at(0), STUB_FAIL: "1", BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.notEqual(withAlert.status, 0);
    assert.match(withAlert.stdout, /Aviso: enviado/);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /backup falhou.*https:\/\/aviso\.test\/hook/);

    const brokenHook = run({ STUB_STAMP: at(0), STUB_FAIL: "1", BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook", STUB_CURL_FAIL: "1" });
    assert.notEqual(brokenHook.status, 0);
    assert.match(brokenHook.text, /falha ao enviar o webhook/);
  });

  test("um backup sem assinatura nao conta como feito: a rotina falha e avisa", () => {
    reset();
    const result = run({ STUB_STAMP: at(0), STUB_UNSIGNED: "1", BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.notEqual(result.status, 0);
    assert.match(result.saved, /Backup local: falhou/);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /backup nao gerou pacote/);
  });

  test("falha da copia externa (destino que nao e pasta): avisa, escreve o resultado e sai != 0", () => {
    reset();
    write(join(root, "nao-e-pasta"), "x");
    const result = run({ STUB_STAMP: at(0), BACKUP_OFFSITE_DIR: join(root, "nao-e-pasta"), BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.notEqual(result.status, 0);
    assert.match(result.text, /Copia externa: falhou/);
    assert.match(result.saved, /copia externa FALHOU/);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /copia externa do backup falhou/);
  });

  test("destino externo que nao existe (ponto de montagem que sumiu): falha e nao cria a pasta no disco local", () => {
    reset();
    const result = run({ STUB_STAMP: at(0), BACKUP_OFFSITE_DIR: join(root, "montagem", "sumida"), BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook" });
    assert.notEqual(result.status, 0);
    assert.match(result.text, /Copia externa: falhou/);
    assert.equal(existsSync(join(root, "montagem")), false);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /copia externa do backup falhou/);
  });

  test("copia externa que chega diferente do que saiu: falha como as outras, avisa e deixa o resultado escrito", () => {
    reset();
    const result = run({ STUB_STAMP: at(0), BACKUP_OFFSITE_DIR: join(root, "offsite"), BACKUP_ALERT_WEBHOOK: "https://aviso.test/hook", PATH: `${join(root, "faulty")}:${join(root, "bin")}:${process.env.PATH}` });
    assert.notEqual(result.status, 0);
    assert.match(result.text, /Copia externa: falhou/);
    assert.match(result.saved, /copia externa FALHOU/);
    assert.match(readFileSync(join(root, "curl.log"), "utf8"), /copia externa do backup falhou/);
    // O backup local ficou, e a retencao rodou: a falha de fora nao desfaz o de dentro.
    assert.equal(existsSync(join(box, "backups", at(0), "bundle.tar.gz.enc.hmac")), true);
  });
});
