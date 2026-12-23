// O ensaio completo do #552, com bancos SQLite de verdade e o tar e o openssl de verdade: gera o backup (backup.sh), o ensaio
// (restore-check.sh) o abre, o restore-open.sh o abre de novo num servidor "novo", o restore-data.sh grava nos volumes de um
// cluster vazio, e o que voltou e comparado, arquivo a arquivo e linha a linha, com o que o backup copiou. O cluster e o kubectl
// de mentira de testing/kubectl: cada volume e uma pasta. O que isto nao prova (k3s de verdade, o `ai-memory restore` real) esta
// na ADR 0085.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SHA = "c".repeat(40);

describe("backup -> ensaio -> abrir -> restaurar -> comparar", () => {
  let root;
  let box;

  const write = (path, content) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const database = (path, table, rows) => {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE ${table} (id TEXT, corpo TEXT)`);
    for (let n = 1; n <= rows; n++) db.exec(`INSERT INTO ${table} VALUES ('linha-${n}', 'corpo ${n}')`);
    db.close();
  };
  /** O conteudo de um banco: cada tabela com as suas linhas, para comparar a origem com o que voltou. */
  const content = (path) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return Object.fromEntries(
        db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map((table) => [table.name, db.prepare(`SELECT * FROM ${table.name} ORDER BY id`).all().map((row) => ({ ...row }))]),
      );
    } finally {
      db.close();
    }
  };
  const tree = (dir) => readdirSync(dir, { recursive: true }).map(String).sort();
  const env = (extra = {}) => ({
    ...process.env,
    PATH: `${join(root, "bin")}:${process.env.PATH}`,
    STUB_ROOT: root,
    REAL_OPENSSL: execFileSync("sh", ["-c", "command -v openssl"], { encoding: "utf8" }).trim(),
    BACKUP_PASSPHRASE_FILE: join(box, "private/backup-passphrase"),
    ...extra,
  });
  const run = (script, args, extra) => spawnSync("bash", [join(root, script), ...args], { cwd: root, encoding: "utf8", env: env(extra) });

  before(() => {
    root = mkdtempSync(join(tmpdir(), "backup-restauracao-"));
    box = join(root, "opt/braid");
    write(join(box, "env.sh"), "export DOMAIN=x.test\n");
    write(join(box, "private/backup-passphrase"), "segredo-de-teste\n");
    write(join(box, "k8s/apps.yaml"), "kind: Deployment\n");
    write(join(box, "release.env"), `export SHA=${SHA}\n`);
    for (const script of ["backup.sh", "backup-lib.sh", "restore-check.sh", "restore-open.sh", "restore-data.sh"]) {
      write(join(root, script), readFileSync(join(HERE, script), "utf8").replaceAll("/opt/braid", box));
    }
    for (const stub of ["kubectl", "docker", "openssl", "ai-memory"]) {
      mkdirSync(join(root, "bin"), { recursive: true });
      copyFileSync(join(HERE, "testing", stub), join(root, "bin", stub));
      chmodSync(join(root, "bin", stub), 0o755);
    }
    const fixtures = join(root, "fixtures");
    database(join(fixtures, "api-data/api.sqlite"), "tasks", 5);
    database(join(fixtures, "api-data/agents.sqlite"), "runs", 3);
    database(join(fixtures, "auth-data/auth.sqlite"), "users", 2);
    write(join(fixtures, "api-data/agent-files/hermes/skills/exemplo/SKILL.md"), "# skill de teste\n");
    write(join(fixtures, "api-data/agent-files/hermes/agents/exemplo.md"), "# agente de teste\n");
    database(join(fixtures, "ai-memory-data/db/memory.sqlite"), "pages", 4);
    write(join(fixtures, "ai-memory-data/wiki/pagina.md"), "# pagina de teste\n");
    write(join(fixtures, "ai-memory-data/wiki/.git/config"), "[core]\n");
    write(join(fixtures, "ai-memory-data/raw/sessao.jsonl"), '{"turno":1}\n');
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("o que o backup copiou do cluster e o que a restauracao grava num cluster vazio", () => {
    // 1. O cluster de origem e o backup.
    cpSync(join(root, "fixtures"), join(root, "vol"), { recursive: true });
    mkdirSync(join(root, "pods"));
    const made = run("backup.sh", [], { BACKUP_REASON: "daily" });
    assert.equal(made.status, 0, made.stderr);
    const stamp = readdirSync(join(box, "backups")).sort().at(-1);
    const package_ = join(box, "backups", stamp);
    assert.deepEqual(readdirSync(package_).sort(), ["bundle.tar.gz.enc", "bundle.tar.gz.enc.hmac", "bundle.tar.gz.enc.sha256"]);

    // 2. O ensaio de restauracao abre o pacote, confere e diz que as linhas sao as da origem.
    const rehearsal = run("restore-check.sh", [package_]);
    assert.equal(rehearsal.status, 0, rehearsal.stderr);
    for (const [bank, rows] of [["api", 5], ["agents", 3], ["auth", 2]]) {
      assert.match(rehearsal.stdout, new RegExp(`${bank}\\.sqlite: ok, 1 tabela, ${rows} linhas, iguais as da origem`));
    }
    assert.match(rehearsal.stdout, /ai-memory\/db\/memory\.sqlite: ok, 1 tabela, 4 linhas/);

    // 3. Um servidor novo: so o pacote copiado, aberto pelo restore-open.sh.
    const copy = mkdtempSync(join(root, "copia-"));
    for (const file of readdirSync(package_)) copyFileSync(join(package_, file), join(copy, file));
    const opened = join(root, "restaurar");
    const open = run("restore-open.sh", [copy, opened]);
    assert.equal(open.status, 0, open.stderr);
    assert.ok(existsSync(join(opened, "env.sh")));

    // 4. Um cluster vazio: os volumes nascem da restauracao, antes do app.
    for (const path of ["vol", "pods", "manifests.yaml", "calls.log"]) rmSync(join(root, path), { recursive: true, force: true });
    mkdirSync(join(root, "pods"));
    const restored = run("restore-data.sh", [join(opened, "backups", stamp)], { RESTORE_TEMPLATE: join(HERE, "apps.template.yaml") });
    assert.equal(restored.status, 0, restored.stderr);

    // 5. O que voltou e o que saiu: cada banco com as mesmas linhas, a pasta das skills igual, o ai-memory com o banco e o wiki.
    const source = (path) => join(root, "fixtures", path);
    const volume = (path) => join(root, "vol", path);
    assert.deepEqual(content(volume("api-data/api.sqlite")), content(source("api-data/api.sqlite")));
    assert.deepEqual(content(volume("api-data/agents.sqlite")), content(source("api-data/agents.sqlite")));
    assert.deepEqual(content(volume("auth-data/auth.sqlite")), content(source("auth-data/auth.sqlite")));
    assert.deepEqual(tree(volume("api-data/agent-files")), tree(source("api-data/agent-files")));
    assert.equal(readFileSync(volume("api-data/agent-files/hermes/skills/exemplo/SKILL.md"), "utf8"), "# skill de teste\n");
    assert.deepEqual(content(volume("ai-memory-data/db/memory.sqlite")), content(source("ai-memory-data/db/memory.sqlite")));
    assert.equal(readFileSync(volume("ai-memory-data/wiki/pagina.md"), "utf8"), "# pagina de teste\n");
    assert.equal(readFileSync(volume("ai-memory-data/raw/sessao.jsonl"), "utf8"), '{"turno":1}\n');
    assert.equal(existsSync(volume("ai-memory-data/wiki/.git/config")), false, "o que o git do wiki executaria nao volta");
    assert.deepEqual(readdirSync(join(root, "pods")), [], "nenhum pod auxiliar fica no cluster");
  });
});
