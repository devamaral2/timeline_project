// Roda o backup.sh de verdade, com o kubectl trocado por um stub (testing/kubectl) e uma "VPS" de mentira num diretorio temporario
// (o script usa /opt/braid; o teste reescreve o prefixo). O `exec` do stub roda o comando que o script mandou, numa pasta que faz
// de volume: os SQLite sao abertos de verdade, o tar e o openssl tambem. Cobre de onde sai cada copia (o proprio pod ou, sem
// container, um pod auxiliar), o que entra no pacote, a autenticacao antes de decifrar e as recusas do proprio backup.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac, pbkdf2Sync } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { podOf } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TESTING = join(HERE, "testing");

describe("backup.sh com kubectl de mentira", () => {
  let root;
  let box; // o "/opt/braid"

  // Tudo o que e credencial na "VPS" de mentira leva este texto: ele nao pode aparecer dentro do pacote.
  const SENTINEL = "SENTINELA-DE-CREDENCIAL";

  const write = (path, content, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (mode) chmodSync(path, mode);
  };
  const database = (path, table, rows) => {
    mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE ${table} (id TEXT)`);
    for (let n = 1; n <= rows; n++) db.exec(`INSERT INTO ${table} VALUES ('linha-${n}')`);
    db.close();
  };

  // `api`, `auth` e `memory`: o estado do deployment. `up` (no ar), `down` (sem container: o `exec` falha), `starting` (container de pe,
  // ainda nao pronto), `broken` (no ar, mas o banco nao abre), `empty` (no ar, sem arquivo de banco), `down-empty` (sem container
  // e sem banco no volume) `absent` (o Deployment nao existe, o volume sim) e `absent-all` (nem um nem outro: servidor novo). `memory` nao tem `broken`.
  // `helper`: o que acontece no pod auxiliar. `ok`, `never-ready`, `broken`, `stuck` (o delete falha).
  // `files`: a pasta das skills e dos agentes. `ok`, `absent` (nunca criada), `changed` (um arquivo mudou durante a leitura: o tar
  // sai inteiro, com 1) e `failed` (o tar sai com 2). `cut`: parte do caminho cujo `cat` sai cortado. `loseRows`: o banco copiado
  // perde as linhas depois de o pod ter contado. `memoryBackup`: `fail` para o `ai-memory backup` recusar.
  // `leftover`: pods que uma execucao interrompida deixou. O stub guarda os pods que existem, em `pods/`.
  const backup = ({ api = "up", auth = "up", helper = "ok", memory = "up", leftover = [], keepBackups = false, files = "ok", reason = "", cut = "", loseRows = false, memoryBackup = "ok", networkpolicy = "" } = {}) => {
    for (const file of ["calls.log", "manifests.yaml", "images.log", "openssl.log"]) rmSync(join(root, file), { force: true });
    for (const dir of [...(keepBackups ? [] : [join(box, "backups")]), join(root, "pods"), join(root, "vol"), join(root, "state"), join(root, "tmp")]) {
      rmSync(dir, { recursive: true, force: true });
    }
    mkdirSync(join(root, "pods"));
    cpSync(join(root, "fixtures"), join(root, "vol"), { recursive: true });
    for (const pod of leftover) write(join(root, "pods", pod), "");
    const deployment = (value) => (value.startsWith("down") ? "down" : value === "broken" || value === "empty" ? "up" : value === "absent-all" ? "absent" : value);
    for (const [name, value] of Object.entries({ api, auth, "ai-memory": memory, helper, files, cut, "lose-rows": loseRows ? "sim" : "no", "ai-memory-backup": memoryBackup, networkpolicy })) {
      write(join(root, "state", name), name === "api" || name === "auth" || name === "ai-memory" ? deployment(value) : value);
    }
    for (const [app, value, banks] of [["api", api, ["api.sqlite", "agents.sqlite"]], ["auth", auth, ["auth.sqlite"]]]) {
      for (const bank of banks) {
        if (value === "broken") writeFileSync(join(root, "vol", `${app}-data`, bank), "isto nao e um banco SQLite");
        if (value === "empty" || value === "down-empty") rmSync(join(root, "vol", `${app}-data`, bank));
      }
    }
    if (files === "absent") rmSync(join(root, "vol/api-data/agent-files"), { recursive: true });
    if (memory === "absent") rmSync(join(root, "vol/ai-memory-data"), { recursive: true });
    if (api === "absent-all") rmSync(join(root, "vol/api-data"), { recursive: true });
    const run = spawnSync("bash", [join(root, "backup.sh")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, STUB_SENTINEL: SENTINEL, REAL_OPENSSL: realOpenssl, BACKUP_REASON: reason },
    });
    const read = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "");
    return {
      status: run.status,
      stderr: run.stderr,
      calls: read("calls.log").split("\n").filter(Boolean),
      manifests: read("manifests.yaml"),
      pods: readdirSync(join(root, "pods")),
      openssl: read("openssl.log").split("\n").filter(Boolean),
    };
  };
  const realOpenssl = execFileSync("sh", ["-c", "command -v openssl"], { encoding: "utf8" }).trim();

  const newest = () => readdirSync(join(box, "backups")).sort().at(-1) ?? "nenhum";
  const destination = () => join(box, "backups", newest());
  const PASSPHRASE = () => join(box, "private/backup-passphrase");

  /** O pacote aberto com a passphrase, num `tar` por pasta: o que o roteiro de restauracao veria. */
  const unpack = () => {
    const out = mkdtempSync(join(root, "aberto-"));
    const bundle = execFileSync("openssl", ["enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-pass", `file:${PASSPHRASE()}`, "-in", join(destination(), "bundle.tar.gz.enc")]);
    execFileSync("tar", ["-xzf", "-", "-C", out], { input: bundle });
    return out;
  };

  /** O conteudo de um arquivo dentro do pacote cifrado, ou null quando ele nao entrou. */
  const archived = (name) => {
    const path = join(unpack(), "backups", newest(), name);
    return existsSync(path) ? readFileSync(path) : null;
  };

  /** O pacote inteiro aberto numa pasta, como o ensaio de restauracao faz: todos os arquivos que ele leva, pelo nome. */
  const everything = () => {
    const out = unpack();
    return new Map(
      readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((path) => [relative(out, path), readFileSync(path, "utf8")]),
    );
  };

  /** A listagem de um .tar de dentro do pacote cifrado, ou null quando ele nao entrou. */
  const listing = (name) => {
    const data = archived(name);
    if (!data) return null;
    return execFileSync("tar", [name.endsWith(".gz") ? "-tzf" : "-tf", "-"], { input: data, encoding: "utf8" }).split("\n").filter(Boolean).sort();
  };
  const agentFilesListing = () => listing("agent-files.tar");

  /** As linhas de cada tabela de um banco que esta dentro do pacote (ou dentro de um .tar.gz dele). */
  const rowsOf = (bytes) => {
    const file = join(mkdtempSync(join(root, "banco-")), "banco.sqlite");
    writeFileSync(file, bytes);
    const db = new DatabaseSync(file, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
    const counts = Object.fromEntries(tables.map((table) => [table.name, db.prepare(`SELECT count(*) AS n FROM ${table.name}`).get().n]));
    db.close();
    return counts;
  };

  /** Os pods de onde saiu cada copia, em `exec`. */
  const filesFrom = (result) => result.calls.filter((call) => / exec /.test(call) && /DIR_VAR=AGENT_FILES_DIR/.test(call)).map((call) => call.match(/ exec (\S+) /)[1]);

  /** O que sobrou na pasta do backup, fora de dentro do pacote. */
  const loose = (dir = destination()) => (existsSync(dir) ? readdirSync(dir).sort() : []);
  const ENCRYPTED_ONLY = ["bundle.tar.gz.enc", "bundle.tar.gz.enc.hmac", "bundle.tar.gz.enc.sha256"];
  const OLD_ENCRYPTED_ONLY = ["bundle.tar.gz.enc", "bundle.tar.gz.enc.sha256"];

  // Uma pasta como a que o script antigo deixava: o pacote cifrado e, ao lado, as copias em claro.
  const oldBackup = (stamp, { bundled, left, passphrase = "segredo-de-teste\n" }) => {
    const dir = join(box, "backups", stamp);
    for (const file of new Set([...bundled, ...left])) write(join(dir, file), `${file} antigo\n`);
    const tar = join(dir, "bundle.tar.gz");
    execFileSync("tar", ["-C", box, "-czf", tar, ...bundled.map((file) => `backups/${stamp}/${file}`)]);
    write(join(root, "old-passphrase"), passphrase);
    execFileSync("openssl", ["enc", "-aes-256-cbc", "-salt", "-pbkdf2", "-iter", "200000", "-pass",
      `file:${join(root, "old-passphrase")}`, "-in", tar, "-out", `${tar}.enc`]);
    writeFileSync(`${tar}.enc.sha256`, execFileSync("sha256sum", [`${tar}.enc`]));
    rmSync(tar);
    for (const file of bundled) if (!left.includes(file)) rmSync(join(dir, file));
    return dir;
  };

  const helperCalls = ({ calls }) => calls.filter((call) => /backup-(api|auth|ai-memory)|^apply| wait /.test(call));

  before(() => {
    root = mkdtempSync(join(tmpdir(), "backup-"));
    box = join(root, "opt/braid");
    for (const dir of ["k8s", "bin"]) mkdirSync(join(box, dir), { recursive: true });
    write(join(box, "env.sh"), "export DOMAIN=x.test\n");
    write(join(box, "private/backup-passphrase"), "segredo-de-teste\n");
    // O que mora em private/ numa VPS de verdade: o token do 1Password, a chave do repositorio e as senhas geradas.
    for (const file of ["onepassword-token", "github-deploy", "generated.env"]) write(join(box, "private", file), `${SENTINEL}\n`);
    write(join(box, "bin/braid-deploy"), "#!/bin/sh\n");
    write(join(box, "k8s/apps.yaml"), "kind: Deployment\n");
    write(join(box, "release.env"), `export SHA=${"a".repeat(40)}\n`);
    write(join(box, "k3s-version.txt"), "v\n");
    write(join(box, "monitoring-version.txt"), "v\n");
    for (const script of ["backup.sh", "backup-lib.sh"]) write(join(root, script), readFileSync(join(HERE, script), "utf8").replaceAll("/opt/braid", box));
    for (const stub of ["kubectl", "docker", "openssl", "ai-memory"]) {
      mkdirSync(join(root, "bin"), { recursive: true });
      copyFileSync(join(TESTING, stub), join(root, "bin", stub));
      chmodSync(join(root, "bin", stub), 0o755);
    }
    // Os volumes do cluster de mentira: o das duas aplicacoes e o do ai-memory, cada um com o que o programa guarda.
    const fixtures = join(root, "fixtures");
    database(join(fixtures, "api-data/api.sqlite"), "tasks", 3);
    database(join(fixtures, "api-data/agents.sqlite"), "runs", 2);
    database(join(fixtures, "auth-data/auth.sqlite"), "users", 2);
    write(join(fixtures, "api-data/agent-files/hermes/skills/exemplo/SKILL.md"), "# skill de teste\n");
    write(join(fixtures, "api-data/agent-files/hermes/agents/exemplo.md"), "# agente de teste\n");
    database(join(fixtures, "ai-memory-data/db/memory.sqlite"), "pages", 2);
    write(join(fixtures, "ai-memory-data/wiki/pagina.md"), "# pagina de teste\n");
    write(join(fixtures, "ai-memory-data/wiki/.git/config"), "[core]\n");
    write(join(fixtures, "ai-memory-data/raw/sessao.jsonl"), "{}\n");
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("no pod com dois containers, a copia entra no container certo: o da API, o do auth, o do ai-memory ou o do pod auxiliar", () => {
    const containers = (result) =>
      [...new Set(result.calls.map((call) => call.match(/ exec (\S+) -c (\S+) /)).filter(Boolean).map((match) => `${match[1]} ${match[2]}`))].sort();
    assert.deepEqual(containers(backup()), ["deploy/ai-memory ai-memory", "deploy/api api", "deploy/auth auth"]);
    assert.deepEqual(containers(backup({ api: "down" })), ["deploy/ai-memory ai-memory", "deploy/api api", "deploy/auth auth", "pod/backup-api backup"]);
    assert.ok(backup().calls.filter((call) => / exec /.test(call)).every((call) => / -c /.test(call)), "todo exec diz o container");
  });

  test("o container que o backup.sh procura no manifesto de producao tem o caminho de cada banco", () => {
    const script = readFileSync(join(HERE, "backup.sh"), "utf8");
    const specs = [...script.matchAll(/"(api|auth) (\w+_DATABASE_PATH) [\w.]+"/g)].map((match) => [match[1], match[2]]);
    assert.equal(specs.length, 3);
    for (const [app, variable] of specs) {
      const container = podOf("apps.template.yaml", app).containers.find((each) => each.name === app);
      assert.ok(container?.env[variable], `${app} sem ${variable}`);
    }
  });

  test("com as aplicacoes no ar, a copia sai do proprio pod e nenhum pod auxiliar e criado", () => {
    const result = backup();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(rowsOf(archived("api.sqlite")), { tasks: 3 });
    // O agents.db mora no volume do pod da API: sai do mesmo pod, em outro arquivo do pacote.
    assert.deepEqual(rowsOf(archived("agents.sqlite")), { runs: 2 });
    assert.deepEqual(rowsOf(archived("auth.sqlite")), { users: 2 });
    assert.deepEqual(helperCalls(result), []);
    assert.deepEqual(loose(), ENCRYPTED_ONLY, "nada em claro fica ao lado do pacote");
    assert.deepEqual(readdirSync(join(root, "vol/api-data")).sort(), ["agent-files", "agents.sqlite", "api.sqlite"], "o pod nao deixa arquivo de passagem no volume");
  });

  test("a contagem de linhas da origem vai no pacote, uma por banco, tirada junto com a copia", () => {
    assert.equal(backup().status, 0);
    const lines = archived("linhas.jsonl").toString().trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines, [
      { banco: "api.sqlite", tabelas: { tasks: 3 } },
      { banco: "agents.sqlite", tabelas: { runs: 2 } },
      { banco: "auth.sqlite", tabelas: { users: 2 } },
    ]);
  });

  test("a copia que o script faz dentro do volume nasce so do usuario do servico", () => {
    // O `node -e` de verdade do backup.sh, com a pasta do volume trocada por uma daqui e a mascara comum.
    const script = readFileSync(join(HERE, "backup.sh"), "utf8").match(/env DB_VAR="\$variable" BANK="\$output" node -e '\n([\s\S]*?)\n {2}'\) \|\| return/)[1];
    const volume = mkdtempSync(join(root, "volume-"));
    database(join(volume, "api.sqlite"), "tasks", 1);
    const previous = process.umask(0o022);
    try {
      execFileSync("node", ["-e", script.replaceAll("/data/", `${volume}/`)], {
        env: { ...process.env, DB_VAR: "API_DATABASE_PATH", BANK: "api.sqlite", API_DATABASE_PATH: join(volume, "api.sqlite") },
      });
    } finally {
      process.umask(previous);
    }
    assert.equal((statSync(join(volume, ".backup.sqlite")).mode & 0o777).toString(8), "600");
  });

  test("backup que falha no meio nao deixa copia em claro", () => {
    const result = backup({ auth: "broken" });
    assert.equal(result.status, 1);
    assert.deepEqual(loose(), []);
  });

  test("pasta antiga: sai so o que o pacote dela contem; o que nao confere fica, com aviso", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    const files = ["api.sqlite", "timeline-secrets.yaml"];
    const covered = oldBackup("20250101T000000Z", { bundled: files, left: files });
    const extra = oldBackup("20250102T000000Z", { bundled: ["api.sqlite"], left: files });
    const otherKey = oldBackup("20250103T000000Z", { bundled: files, left: files, passphrase: "outra\n" });

    const result = backup({ keepBackups: true });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(loose(covered), OLD_ENCRYPTED_ONLY);
    assert.deepEqual(loose(extra), [...OLD_ENCRYPTED_ONLY, "timeline-secrets.yaml"], "so existe fora do pacote");
    assert.deepEqual(loose(otherKey), ["api.sqlite", ...OLD_ENCRYPTED_ONLY, "timeline-secrets.yaml"]);
    assert.match(result.stderr, /Backup antigo mantido::20250102T000000Z/);
    assert.match(result.stderr, /Backup antigo mantido::20250103T000000Z/);
    assert.doesNotMatch(result.stderr, /Backup antigo mantido::20250101T000000Z/);
  });

  test("o pacote leva os bancos, a memoria, os manifests e a configuracao, e nenhum Secret do cluster nem arquivo de credencial", () => {
    const result = backup();
    assert.equal(result.status, 0, result.stderr);
    const stamp = newest();
    const files = everything();
    for (const name of ["api.sqlite", "agents.sqlite", "auth.sqlite", "agent-files.tar", "ai-memory.tar.gz", "ai-memory-raw.tar", "linhas.jsonl"]) {
      assert.ok(files.has(`backups/${stamp}/${name}`), name);
    }
    for (const name of ["env.sh", "release.env", "k3s-version.txt", "monitoring-version.txt", "k8s/apps.yaml", "bin/braid-deploy"]) {
      assert.ok(files.has(name), `falta ${name} no pacote: ${[...files.keys()]}`);
    }
    for (const [name, content] of files) assert.ok(!content.includes(SENTINEL), `${name} leva uma credencial`);
    assert.deepEqual([...files.keys()].filter((name) => /^private\/|secrets?\.ya?ml$/.test(name)), []);
    // Nem chega a ler um Secret: o que nao sai do cluster nao fica em disco nem por um instante.
    assert.deepEqual(result.calls.filter((call) => / get secrets?\b/.test(call)), []);
  });

  test("um Secret escrito a mao num arquivo de manifest fica fora do pacote, com aviso", () => {
    write(join(box, "k8s/solto.yaml"), `apiVersion: v1\nkind: Secret\nstringData: {token: ${SENTINEL}}\n`);
    try {
      const result = backup();
      assert.equal(result.status, 0, result.stderr);
      const files = everything();
      assert.equal(files.has("k8s/solto.yaml"), false);
      assert.ok(files.has("k8s/apps.yaml"));
      assert.match(result.stderr, /Manifest fora do backup::k8s\/solto.yaml/);
    } finally {
      rmSync(join(box, "k8s/solto.yaml"));
    }
  });

  /** Assina um pacote montado pelo teste, com o `node:crypto`: nada em comum com o roteiro. */
  const sign = (dir, passphrase = "segredo-de-teste") => {
    const salt = "0011223344556677";
    const key = pbkdf2Sync(passphrase, Buffer.from(salt, "hex"), 200_000, 32, "sha512");
    const mac = createHmac("sha256", key).update(readFileSync(join(dir, "bundle.tar.gz.enc"))).digest("hex");
    writeFileSync(join(dir, "bundle.tar.gz.enc.hmac"), `braid-hmac-v1 ${salt} ${mac}\n`);
  };

  /**
   * Monta um pacote como o backup.sh monta, a partir de uma pasta aberta e alterada pelo teste, cifrado e assinado com a passphrase
   * dada: e o que quem tem a passphrase consegue fazer, e o que o ensaio tem de pegar pelo conteudo.
   */
  const repack = (open, passphrase = "segredo-de-teste") => {
    const dir = mkdtempSync(join(root, "alterado-"));
    write(join(root, "passphrase-repack"), `${passphrase}\n`);
    execFileSync("bash", ["-c", 'tar -C "$1" -czf - . | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass "file:$0" -out "$2/bundle.tar.gz.enc" && cd "$2" && sha256sum bundle.tar.gz.enc > bundle.tar.gz.enc.sha256',
      join(root, "passphrase-repack"), open, dir]);
    sign(dir, passphrase);
    return dir;
  };

  /** O ensaio de restauracao (docs/runbook/restaurar-backup.md) sobre a pasta de um backup. */
  const rehearse = (dir, { passphrase = "private/backup-passphrase" } = {}) => {
    const temporary = mkdtempSync(join(root, "tmp-"));
    for (const file of ["images.log", "openssl.log"]) rmSync(join(root, file), { force: true });
    for (const script of ["restore-check.sh", "backup-lib.sh"]) write(join(root, script), readFileSync(join(HERE, script), "utf8").replaceAll("/opt/braid", box));
    const run = spawnSync("bash", [join(root, "restore-check.sh"), dir], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, REAL_OPENSSL: realOpenssl, TMPDIR: temporary, BACKUP_PASSPHRASE_FILE: join(box, passphrase) },
    });
    const read = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "");
    return {
      status: run.status,
      stdout: run.stdout,
      stderr: run.stderr,
      images: read("images.log").trim(),
      // As chamadas do openssl que decifram: nenhuma quando o pacote e recusado antes.
      decrypted: read("openssl.log").split("\n").filter((call) => /\benc\b.* -d\b/.test(call)),
      left: readdirSync(temporary),
    };
  };

  test("o ensaio de restauracao abre o pacote novo, confere os bancos e apaga o que abriu", () => {
    assert.equal(backup().status, 0);
    const copy = mkdtempSync(join(root, "copia-"));
    // Fora da pasta em que nasceu, como o pacote baixado para outra maquina: o .sha256 guarda o caminho antigo.
    for (const file of ENCRYPTED_ONLY) writeFileSync(join(copy, file), readFileSync(join(destination(), file)));
    for (const dir of [destination(), copy]) {
      const result = rehearse(dir);
      assert.equal(result.status, 0, result.stderr);
      for (const [name, table, rows] of [["api", "tabela", 3], ["agents", "tabela", 2], ["auth", "tabela", 2]]) {
        assert.match(result.stdout, new RegExp(`${name}\\.sqlite: ok, 1 ${table}, ${rows} linhas, iguais as da origem`));
      }
      assert.match(result.stdout, /ai-memory\/db\/memory\.sqlite: ok, 1 tabela, 2 linhas/);
      assert.match(result.stdout, new RegExp(`Release do pacote: ${"a".repeat(40)}`));
      assert.equal(result.images, `braid-api:${"a".repeat(40)}`);
      assert.deepEqual(result.left, [], "nada aberto fica em disco");
    }
  });

  test("ensaio de um pacote alterado, de um banco que falta ou de um banco com linhas a menos: falha e nao deixa nada", () => {
    assert.equal(backup().status, 0);
    const package_ = join(destination(), "bundle.tar.gz.enc");
    const bytes = readFileSync(package_);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(package_, bytes);
    const changed = rehearse(destination());
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /nao confere com o \.sha256/);
    assert.deepEqual(changed.decrypted, [], "recusado antes de decifrar");
    assert.deepEqual(changed.left, []);

    // Um pacote sem o banco da API: quem tem a passphrase o monta assinado, e o ensaio pega pelo conteudo.
    assert.equal(backup().status, 0);
    const open = unpack();
    rmSync(join(open, "backups", newest(), "api.sqlite"));
    const missing = rehearse(repack(open));
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /falta api\.sqlite/);
    assert.deepEqual(missing.left, []);

    // Um banco com linhas a menos do que a contagem que o proprio backup tirou da origem.
    assert.equal(backup().status, 0);
    const fewer = unpack();
    const db = new DatabaseSync(join(fewer, "backups", newest(), "api.sqlite"));
    db.exec("DELETE FROM tasks WHERE id = 'linha-3'");
    db.close();
    const lost = rehearse(repack(fewer));
    assert.equal(lost.status, 1);
    assert.match(lost.stdout, /api\.sqlite: ok, 1 tabela, 2 linhas, DIFERENTES das da origem em tasks/);
    assert.deepEqual(lost.left, []);
  });

  test("o ensaio recusa um agent-files.tar com atalho ou com caminho fora da pasta", () => {
    for (const [kind, message] of [["link", /atalhos/], ["outside", /entradas fora da pasta/]]) {
      assert.equal(backup().status, 0);
      const open = unpack();
      const folder = mkdtempSync(join(root, "pasta-"));
      write(join(folder, "agent-files/hermes/x.md"), "x\n");
      const tar = join(open, "backups", newest(), "agent-files.tar");
      if (kind === "link") {
        symlinkSync("/etc/passwd", join(folder, "agent-files/atalho"));
        execFileSync("tar", ["-C", folder, "-cf", tar, "agent-files"]);
      } else {
        execFileSync("tar", ["-P", "-cf", tar, join(folder, "agent-files/hermes/x.md")]);
      }
      const result = rehearse(repack(open));
      assert.equal(result.status, 1, kind);
      assert.match(result.stderr, message);
      assert.deepEqual(result.left, []);
    }
  });

  for (const app of ["api", "auth"]) {
    test(`${app} sem container no ar: a copia sai do volume por um pod auxiliar, que e removido`, () => {
      const result = backup({ [app]: "down" });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(archived(`${app}.sqlite`));
      assert.ok(result.calls.some((call) => call.includes(`exec pod/backup-${app}`)), "a copia saiu do pod auxiliar");
      if (app === "api") assert.ok(archived("agents.sqlite"));
      assert.match(result.manifests, new RegExp(`claimName: ${app}-data`));
      assert.match(result.manifests, new RegExp(`image: "braid-${app}:abc123"`));
      assert.match(result.manifests, /imagePullPolicy: Never/);
      // Os bancos sao 0600 do usuario do servico (uid 1000): o auxiliar tem de rodar como ele.
      assert.match(result.manifests, /runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000/);
      assert.match(result.manifests, new RegExp(`name: ${app.toUpperCase()}_DATABASE_PATH, value: "/data/${app}.sqlite"`));
      if (app === "api") assert.match(result.manifests, /name: AGENTS_DATABASE_PATH, value: "\/data\/agents.sqlite"/);
      // Fora do seletor do Service: o pod auxiliar nao pode receber trafego.
      assert.doesNotMatch(result.manifests, new RegExp(`app: ${app}\\b`));
      assert.deepEqual(result.pods, [], "o pod auxiliar nao fica no cluster");
      assert.match(result.stderr, /Backup pelo volume/);
      // O deployment fica como estava: quem troca o pod quebrado e o apply do deploy.
      assert.deepEqual(result.calls.filter((call) => /\b(scale|patch|rollout|edit)\b/.test(call)), []);
    });
  }

  test("container de pe mas ainda nao pronto: a copia sai dele, sem pod auxiliar", () => {
    const result = backup({ api: "starting" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(archived("api.sqlite"));
    assert.deepEqual(helperCalls(result), []);
  });

  test("aplicacao no ar e copia que falha: o backup para, sem contornar pelo volume", () => {
    const result = backup({ api: "broken" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Backup do SQLite de api falhou/);
    assert.deepEqual(helperCalls(result), []);
  });

  for (const helper of ["never-ready", "broken"]) {
    test(`pod auxiliar ${helper}: o backup para e o pod e removido`, () => {
      const result = backup({ api: "down", helper });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Backup do SQLite de api falhou/);
      assert.deepEqual(result.pods, []);
      assert.equal(existsSync(join(destination(), "bundle.tar.gz.enc")), false);
    });
  }

  test("pod que sobrou de uma execucao interrompida: e apagado antes de criar o novo", () => {
    const result = backup({ api: "down", leftover: ["backup-api"] });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(archived("api.sqlite"));
    assert.deepEqual(result.pods, []);
  });

  test("pod que sobrou e nao se deixa apagar: o backup para sem criar outro", () => {
    const result = backup({ api: "down", helper: "stuck", leftover: ["backup-api"] });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Backup do SQLite de api falhou/);
    assert.equal(result.manifests, "");
    assert.equal(existsSync(join(destination(), "bundle.tar.gz.enc")), false);
  });

  test("volume sem arquivo de banco: pula so esse banco e avisa", () => {
    const result = backup({ api: "down-empty" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /api ainda sem banco SQLite \(api.sqlite\)/);
    assert.match(result.stderr, /api ainda sem banco SQLite \(agents.sqlite\)/);
    assert.equal(archived("api.sqlite"), null);
    assert.equal(archived("agents.sqlite"), null);
    assert.ok(archived("auth.sqlite"));
  });

  test("primeiro deploy, com a aplicacao no ar e sem banco: pula como antes", () => {
    const result = backup({ auth: "empty" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /auth ainda sem banco SQLite/);
    assert.deepEqual(helperCalls(result), []);
  });

  test("o volume existe e o Deployment nao: o backup para em vez de dar o banco por inexistente; sem nenhum dos dois e um servidor novo", () => {
    const result = backup({ api: "absent" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /O volume api-data existe sem o Deployment api/);
    assert.deepEqual(helperCalls(result), []);
    assert.deepEqual(loose(), []);

    const fresh = backup({ api: "absent-all" });
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.match(fresh.stderr, /api ainda sem banco SQLite \(api.sqlite\)/);
    assert.equal(archived("api.sqlite"), null);
    assert.ok(archived("auth.sqlite"));
  });

  test("a pasta das skills e dos agentes entra no pacote cifrado como agent-files.tar, e nada dela fica em claro", () => {
    const result = backup();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(agentFilesListing(), [
      "agent-files/",
      "agent-files/hermes/",
      "agent-files/hermes/agents/",
      "agent-files/hermes/agents/exemplo.md",
      "agent-files/hermes/skills/",
      "agent-files/hermes/skills/exemplo/",
      "agent-files/hermes/skills/exemplo/SKILL.md",
    ]);
    // Sai do pod da API, que e quem tem o volume, e so por exec: nenhum pod auxiliar com a aplicacao no ar.
    assert.deepEqual([...new Set(filesFrom(result))], ["deploy/api"]);
    assert.deepEqual(helperCalls(result), []);
    assert.deepEqual(loose(), ENCRYPTED_ONLY);
  });

  test("a pasta que o backup.sh copia e a que o manifesto de producao da ao container da API e ao worker", () => {
    for (const deployment of ["api", "worker"]) {
      assert.equal(podOf("apps.template.yaml", deployment).containers.find((each) => each.name === deployment).env.AGENT_FILES_DIR, "/data/agent-files");
    }
    assert.match(readFileSync(join(HERE, "backup.sh"), "utf8"), /backup_item copy_agent_files api AGENT_FILES_DIR agent-files\.tar/);
  });

  test("pasta das skills ainda nao criada: o backup segue sem ela e avisa", () => {
    const result = backup({ files: "absent" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /A pasta de skills e agentes ainda nao existe/);
    assert.equal(agentFilesListing(), null);
    assert.ok(archived("api.sqlite"));
    assert.deepEqual(loose(), ENCRYPTED_ONLY);
  });

  test("copia cortada no caminho (o resumo do pod nao e o do que chegou): o backup para e nada fica em claro", () => {
    for (const [cut, what] of [["agent-files", /Backup da pasta de skills e agentes falhou/], [".backup.sqlite", /Backup do SQLite de api falhou/], ["snapshot", /Backup do volume do ai-memory falhou/]]) {
      const result = backup({ cut });
      assert.equal(result.status, 1, cut);
      assert.match(result.stderr, /chegou cortada ou diferente/, cut);
      assert.match(result.stderr, what, cut);
      assert.deepEqual(loose(), [], cut);
    }
  });

  test("um arquivo que muda durante a leitura (tar com 1) nao para o deploy; uma falha do tar (2) para", () => {
    const changed = backup({ files: "changed" });
    assert.equal(changed.status, 0, changed.stderr);
    assert.equal(agentFilesListing()?.includes("agent-files/hermes/skills/exemplo/SKILL.md"), true);
    const failed = backup({ files: "failed" });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Backup da pasta de skills e agentes falhou/);
    assert.deepEqual(loose(), []);
  });

  test("API fora do ar: a pasta das skills sai do volume pelo pod auxiliar, que e removido", () => {
    const result = backup({ api: "down" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(filesFrom(result).at(-1), "pod/backup-api", "a copia que valeu saiu do pod auxiliar");
    assert.match(result.manifests, /name: AGENT_FILES_DIR, value: "\/data\/agent-files"/);
    assert.deepEqual(result.pods, []);
    assert.equal(agentFilesListing()?.includes("agent-files/hermes/skills/exemplo/SKILL.md"), true);
  });

  test("o ensaio de restauracao confere a pasta das skills e avisa quando o pacote nao a tem", () => {
    assert.equal(backup().status, 0);
    const complete = rehearse(destination());
    assert.equal(complete.status, 0, complete.stderr);
    assert.match(complete.stdout, /agent-files\.tar: 2 arquivo\(s\)/);
    assert.doesNotMatch(complete.stderr, /agent-files/);

    assert.equal(backup({ files: "absent" }).status, 0);
    const without = rehearse(destination());
    assert.equal(without.status, 0, without.stderr);
    assert.match(without.stderr, /AVISO: o pacote nao tem a pasta das skills e dos agentes/);
  });

  test("o volume do ai-memory entra no pacote pelo retrato do proprio programa, com o raw/ ao lado, e nada fica em claro", () => {
    const result = backup();
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.calls.some((call) => / exec deploy\/ai-memory -c ai-memory /.test(call)), "o retrato sai do pod no ar");
    assert.deepEqual(helperCalls(result), []);
    const snapshot = listing("ai-memory.tar.gz");
    assert.ok(snapshot.includes("db/memory.sqlite") && snapshot.includes("wiki/pagina.md"), `${snapshot}`);
    assert.deepEqual(listing("ai-memory-raw.tar"), ["raw/", "raw/sessao.jsonl"]);
    // O banco do retrato e o do volume, aberto de dentro do pacote.
    const open = mkdtempSync(join(root, "retrato-"));
    writeFileSync(join(open, "ai-memory.tar.gz"), archived("ai-memory.tar.gz"));
    execFileSync("tar", ["-xzf", join(open, "ai-memory.tar.gz"), "-C", open, "db/memory.sqlite"]);
    assert.deepEqual(rowsOf(readFileSync(join(open, "db/memory.sqlite"))), { pages: 2 });
    assert.deepEqual(loose(), ENCRYPTED_ONLY);
    assert.deepEqual(readdirSync(join(root, "vol/ai-memory-data")).sort(), ["db", "raw", "wiki"], "o pod nao deixa o retrato no volume");

    const checked = rehearse(destination());
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /ai-memory\.tar\.gz: \d+ arquivo\(s\)/);
    assert.match(checked.stdout, /ai-memory-raw\.tar: 1 arquivo\(s\)/);
  });

  test("ai-memory fora do ar: o retrato sai de um pod auxiliar da API, sem rede, que e removido", () => {
    const result = backup({ memory: "down" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.calls.some((call) => / exec pod\/backup-ai-memory -c backup /.test(call)));
    assert.match(result.stderr, /ai-memory fora do ar/);
    assert.deepEqual(result.pods, []);
    const open = mkdtempSync(join(root, "retrato-"));
    writeFileSync(join(open, "ai-memory.tar.gz"), archived("ai-memory.tar.gz"));
    execFileSync("tar", ["-xzf", join(open, "ai-memory.tar.gz"), "-C", open, "db/memory.sqlite", "wiki/pagina.md"]);
    assert.deepEqual(rowsOf(readFileSync(join(open, "db/memory.sqlite"))), { pages: 2 });
    assert.deepEqual(listing("ai-memory-raw.tar"), ["raw/", "raw/sessao.jsonl"]);
  });

  // D4 (ADR 0085/0086): o namespace ai-memory so restringe quem ENTRA no ai-memory; um pod auxiliar ali nasceria com a rede livre.
  test("o auxiliar do ai-memory so e criado depois de uma politica que nega a rede dele, e que nao pega o proprio ai-memory", () => {
    const result = backup({ memory: "down" });
    assert.equal(result.status, 0, result.stderr);
    const documents = result.manifests.split(/^---$/m).filter((doc) => doc.trim());
    const policy = documents.findIndex((doc) => /kind: NetworkPolicy/.test(doc));
    const pod = documents.findIndex((doc) => /kind: Pod[\s\S]*namespace: ai-memory/.test(doc));
    assert.ok(policy >= 0 && pod >= 0 && policy < pod, `a politica vem antes do pod (${policy}, ${pod})`);
    const text = documents[policy];
    assert.match(text, /namespace: ai-memory/);
    assert.match(text, /policyTypes: \[Ingress, Egress\]/);
    assert.match(text, /values: \[braid-backup, braid-restore\]/);
    assert.doesNotMatch(text, /^\s*(ingress|egress):/m, "sem regra nenhuma: nega tudo");
    assert.doesNotMatch(text, /ai-memory\b[^\n]*\n?[^\n]*values: \[[^\]]*\bai-memory\b/, "o ai-memory nao e selecionado");
    assert.match(documents[pod], /labels: \{app: braid-backup\}/);
    // No ar, o retrato sai pelo exec do proprio ai-memory: nenhuma politica nem pod.
    assert.equal(backup().manifests, "");
  });

  test("se a politica de isolamento nao se aplica, o pod auxiliar do ai-memory nao nasce e o backup para", () => {
    const result = backup({ memory: "down", networkpolicy: "auxiliares-sem-rede" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Backup do volume do ai-memory falhou/);
    assert.doesNotMatch(result.manifests, /kind: Pod/);
    assert.deepEqual(loose(), []);
  });

  test("ai-memory ainda nao instalado: avisa e segue, sem o retrato no pacote", () => {
    const result = backup({ memory: "absent" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /O ai-memory ainda nao esta instalado/);
    assert.equal(archived("ai-memory.tar.gz"), null);
    assert.equal(archived("ai-memory-raw.tar"), null);
    assert.ok(archived("api.sqlite"));
  });

  test("o programa do ai-memory recusa o backup: o backup todo para e nada fica em claro", () => {
    const result = backup({ memoryBackup: "fail" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Backup do volume do ai-memory falhou/);
    assert.deepEqual(loose(), []);
  });

  test("mudar um byte do pacote e refazer o .sha256 ainda e recusado na autenticacao, antes de decifrar", () => {
    assert.equal(backup().status, 0);
    const file = join(destination(), "bundle.tar.gz.enc");
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
    writeFileSync(`${file}.sha256`, execFileSync("sha256sum", [file]));
    const result = rehearse(destination());
    assert.equal(result.status, 1);
    assert.match(result.stderr, /autenticacao \(HMAC\) antes de decifrar/);
    assert.doesNotMatch(result.stderr, /Nao consegui abrir/);
    assert.deepEqual(result.decrypted, [], "o openssl nao chegou a decifrar");
    assert.deepEqual(result.left, []);
  });

  test("o proprio backup abre e confere o pacote; banco invalido faz o backup falhar sem deixar pacote", () => {
    // Um banco que o pod copia, conta e entrega sem as linhas da origem: a contagem do pacote nao bate com o que veio.
    const result = backup({ loseRows: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /nao passou na propria conferencia/);
    assert.match(result.stderr, /Um banco do pacote nao passou/);
    assert.deepEqual(loose(), []);
    assert.deepEqual(result.openssl.filter((call) => / -d\b/.test(call)).length > 0, true, "a conferencia abriu o proprio pacote");
  });

  test("o backup de deploy e marcado para a retencao diaria nunca apagar um deploy recente", () => {
    const result = backup({ reason: "deploy" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(destination(), ".deploy")), true);
    assert.equal(backup({ keepBackups: true }).status, 0);
    assert.equal(existsSync(join(destination(), ".deploy")), false);
  });

  /** A assinatura esperada de um pacote, calculada pelo `node:crypto`, que nao tem nada em comum com o roteiro. */
  const expectedSignature = (dir, passphrase) => {
    const [format, salt] = readFileSync(join(dir, "bundle.tar.gz.enc.hmac"), "utf8").trim().split(" ");
    const key = pbkdf2Sync(passphrase, Buffer.from(salt, "hex"), 200_000, 32, "sha512");
    return `${format} ${salt} ${createHmac("sha256", key).update(readFileSync(join(dir, "bundle.tar.gz.enc"))).digest("hex")}`;
  };

  test("a assinatura sai do conteudo do arquivo da passphrase: outra passphrase, outra assinatura", () => {
    assert.equal(backup().status, 0);
    const signature = readFileSync(join(destination(), "bundle.tar.gz.enc.hmac"), "utf8").trim();
    assert.equal(signature, expectedSignature(destination(), "segredo-de-teste"));
    assert.notEqual(signature, expectedSignature(destination(), "outra-passphrase"));
    // A quebra de linha que o editor poe no fim do arquivo nao muda a chave, como no `-pass file:` da cifra.
    write(join(box, "private/sem-quebra"), "segredo-de-teste");
    assert.equal(rehearse(destination(), { passphrase: "private/sem-quebra" }).status, 0);
    // Outra passphrase abre o `.sha256` e nao passa na assinatura: recusado antes de decifrar.
    write(join(box, "private/outra"), "outra-passphrase\n");
    const wrong = rehearse(destination(), { passphrase: "private/outra" });
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /autenticacao \(HMAC\) antes de decifrar/);
    assert.deepEqual(wrong.decrypted, []);
  });

  test("pacote adulterado e reassinado sem a passphrase e recusado antes de decifrar", () => {
    assert.equal(backup().status, 0);
    const file = join(destination(), "bundle.tar.gz.enc");
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
    writeFileSync(`${file}.sha256`, execFileSync("sha256sum", [file]));
    // Quem controla a pasta, mas nao tem a passphrase, assina com o que tem: o caminho do arquivo dela, ou um palpite.
    const salt = readFileSync(`${file}.hmac`, "utf8").split(" ")[1];
    for (const guess of [join(box, "private/backup-passphrase"), "palpite"]) {
      const key = pbkdf2Sync(guess, Buffer.from(salt, "hex"), 200_000, 32, "sha512");
      writeFileSync(`${file}.hmac`, `braid-hmac-v1 ${salt} ${createHmac("sha256", key).update(bytes).digest("hex")}\n`);
      const result = rehearse(destination());
      assert.equal(result.status, 1);
      assert.match(result.stderr, /autenticacao \(HMAC\) antes de decifrar/);
      assert.deepEqual(result.decrypted, []);
      assert.deepEqual(result.left, []);
    }
  });

  test("sem assinatura o pacote e recusado antes de decifrar, e nao ha opcao para abri-lo mesmo assim", () => {
    assert.equal(backup().status, 0);
    rmSync(join(destination(), "bundle.tar.gz.enc.hmac"));
    const refused = rehearse(destination());
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /sem assinatura/);
    assert.match(refused.stderr, /historico do git/);
    assert.deepEqual(refused.decrypted, []);
    assert.deepEqual(refused.left, []);
    assert.doesNotMatch(readFileSync(join(HERE, "restore-check.sh"), "utf8") + readFileSync(join(HERE, "restore-open.sh"), "utf8"), /copia-sem-assinatura/);
  });
});
