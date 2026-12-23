// Roda o backup.sh de verdade, com o kubectl trocado por um stub e uma "VPS" de mentira num diretorio temporario (o
// script usa /opt/braid; o teste reescreve o prefixo). Cobre de onde sai a copia do SQLite quando a aplicacao esta no
// ar e quando nao ha container onde entrar (migration que falha na subida). O tar e o openssl sao os de verdade.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac, pbkdf2Sync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { podOf } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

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

  // `api` e `auth`: o estado do deployment. `up` (no ar), `down` (sem container), `starting` (container de pe, ainda nao
  // pronto), `broken` (no ar, mas a copia falha), `empty` (no ar, sem arquivo de banco).
  // `helper`: o que acontece no pod auxiliar. `ok`, `never-ready`, `broken`, `empty`, `stuck` (o delete falha).
  // `files`: a pasta das skills e dos agentes. `ok`, `absent` (nunca criada), `broken` (o tar falha), `changed` (um arquivo mudou durante a leitura: o tar sai inteiro, com 1), `failed` (o tar sai com 2) e `cut` (o tar sai cortado).
  // `leftover`: pods que uma execucao interrompida deixou. O stub guarda os pods que existem, em `pods/`.
  const backup = ({ api = "up", auth = "up", helper = "ok", memory = "up", leftover = [], keepBackups = false, real = true, files = "ok", reason = "" } = {}) => {
    for (const file of ["calls.log", "manifests.yaml", "files-from.log"]) rmSync(join(root, file), { force: true });
    for (const dir of [...(keepBackups ? [] : [join(box, "backups")]), join(root, "pods")]) rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(root, "pods"));
    for (const pod of leftover) write(join(root, "pods", pod), "");
    write(join(root, "state-api"), api);
    write(join(root, "state-auth"), auth);
    write(join(root, "state-ai-memory"), memory);
    write(join(root, "helper"), helper);
    write(join(root, "files"), files);
    // Com `real`, o que sai do pod sao os arquivos SQLite de `fixtures/`; sem ele, um texto que diz de onde a copia saiu.
    write(join(root, "real"), real ? "sim" : "nao");
    const run = spawnSync("bash", [join(root, "backup.sh")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, BACKUP_REASON: reason },
    });
    const read = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "");
    return {
      status: run.status,
      stderr: run.stderr,
      calls: read("calls.log").split("\n").filter(Boolean),
      manifests: read("manifests.yaml"),
      pods: readdirSync(join(root, "pods")),
    };
  };

  const newest = () => readdirSync(join(box, "backups")).sort().at(-1);
  const destination = () => join(box, "backups", newest());

  /** O conteudo de um arquivo dentro do pacote cifrado, ou null quando ele nao entrou. */
  const archived = (name) => {
    const stamp = newest();
    const bundle = execFileSync("openssl", [
      "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000",
      "-pass", `file:${join(box, "private/backup-passphrase")}`,
      "-in", join(destination(), "bundle.tar.gz.enc"),
    ]);
    const run = spawnSync("tar", ["-xzOf", "-", `backups/${stamp}/${name}`], { input: bundle, encoding: "utf8" });
    return run.status === 0 ? run.stdout.trim() : null;
  };

  /** O pacote inteiro aberto numa pasta, como o ensaio de restauracao faz: todos os arquivos que ele leva, pelo nome. */
  const everything = () => {
    const out = mkdtempSync(join(root, "aberto-"));
    const bundle = execFileSync("openssl", [
      "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000",
      "-pass", `file:${join(box, "private/backup-passphrase")}`,
      "-in", join(destination(), "bundle.tar.gz.enc"),
    ]);
    execFileSync("tar", ["-xzf", "-", "-C", out], { input: bundle });
    return new Map(
      readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((path) => [relative(out, path), readFileSync(path, "utf8")]),
    );
  };

  /** A listagem do agent-files.tar de dentro do pacote cifrado, ou null quando ele nao entrou. */
  const agentFilesListing = () => {
    const stamp = newest();
    const bundle = execFileSync("openssl", [
      "enc", "-d", "-aes-256-cbc", "-pbkdf2", "-iter", "200000",
      "-pass", `file:${join(box, "private/backup-passphrase")}`,
      "-in", join(destination(), "bundle.tar.gz.enc"),
    ]);
    const inner = spawnSync("tar", ["-xzOf", "-", `backups/${stamp}/agent-files.tar`], { input: bundle });
    if (inner.status !== 0) return null;
    return execFileSync("tar", ["-tf", "-"], { input: inner.stdout, encoding: "utf8" }).split("\n").filter(Boolean).sort();
  };

  /** O que sai do pod com `kubectl exec ... DIR_VAR=`, de onde a pasta foi copiada. */
  const filesFrom = () => (existsSync(join(root, "files-from.log")) ? readFileSync(join(root, "files-from.log"), "utf8").trim().split("\n") : []);

  /** O que sobrou na pasta do backup, fora de dentro do pacote. */
  const loose = (dir = destination()) => readdirSync(dir).sort();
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

  const helperCalls = ({ calls }) => calls.filter((call) => /backup-(api|auth)|^apply| wait /.test(call));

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
    write(
      join(root, "bin/kubectl"),
      `#!/bin/bash
echo "$*" | head -n 1 >> "$STUB_ROOT/calls.log"
args="$*"
if [[ "$args" == *"-n ai-memory get deployment"* ]]; then
  [[ -f "$STUB_ROOT/state-ai-memory" && "$(cat "$STUB_ROOT/state-ai-memory")" != absent ]] || exit 1
  echo 1; exit 0
fi
if [[ "$args" == *"exec deploy/ai-memory"* ]]; then
  [[ "$(cat "$STUB_ROOT/state-ai-memory")" != down ]] || exit 1
  cat "$STUB_ROOT/fixtures/ai-memory.tar"; exit 0
fi
if [[ "$args" == *"get deployment"* ]]; then
  app=$5
  state=$(cat "$STUB_ROOT/state-$app")
  case "$args" in
    *readyReplicas*) [[ "$state" == down || "$state" == starting ]] || echo 1 ;;
    *AGENTS_DATABASE_PATH*".value}"*) echo "/data/agents.sqlite" ;;
    *AGENT_FILES_DIR*".value}"*) echo "/data/agent-files" ;;
    *".value}"*) echo "/data/$app.sqlite" ;;
    *".image}"*) echo "braid-$app:abc123" ;;
  esac
  exit 0
fi
if [[ "$args" == *" exec deploy/"* || "$args" == *" exec pod/backup-"* ]]; then
  target=$4
  if [[ "$target" == pod/* ]]; then
    state=$(cat "$STUB_ROOT/helper")
  else
    state=$(cat "$STUB_ROOT/state-\${target#deploy/}")
  fi
  [[ "$state" != down ]] || { echo "error: unable to upgrade connection: container not found" >&2; exit 1; }
  if [[ "$args" == *DIR_VAR=* ]]; then
    case "$(cat "$STUB_ROOT/files")" in
      absent) echo "sem pasta de skills e agentes" >&2; exit 3 ;;
      broken) echo "tar: erro" >&2; exit 1 ;;
      cut) tar -C "$STUB_ROOT/fixtures" -cf - agent-files | head -c 100; exit 0 ;;
      # O comando de verdade do backup.sh, com um tar que termina com 1 (um arquivo mudou durante a leitura) ou 2 (falha).
      changed|failed)
        [[ "$(cat "$STUB_ROOT/files")" == changed ]] && status=1 || status=2
        printf '#!/bin/bash\n/usr/bin/tar "$@"\nexit %s\n' "$status" > "$STUB_ROOT/faketar/tar"
        chmod +x "$STUB_ROOT/faketar/tar"
        DIR_VAR=AGENT_FILES_DIR AGENT_FILES_DIR="$STUB_ROOT/fixtures/agent-files" PATH="$STUB_ROOT/faketar:$PATH" bash -c "\${@: -1}"
        exit $? ;;
    esac
    echo "$4" >> "$STUB_ROOT/files-from.log"
    tar -C "$STUB_ROOT/fixtures" -cf - agent-files
    exit 0
  fi
  if [[ "$args" == *DB_VAR=* ]]; then var=\${args#*DB_VAR=}; echo "\${var%% *}" > "$STUB_ROOT/last-var"; fi
  if [[ "$args" == *"cat /data/.backup.sqlite"* ]]; then
    if [[ "$(cat "$STUB_ROOT/real")" == sim ]]; then cat "$STUB_ROOT/fixtures/$(cat "$STUB_ROOT/last-var")"; else echo "copia de $target"; fi
    exit 0
  fi
  [[ "$state" != broken ]] || { echo "integrity_check: corrompido" >&2; exit 1; }
  [[ "$state" != empty ]] || { echo "sem banco SQLite" >&2; exit 3; }
  exit 0
fi
if [[ "$args" == *"apply -f -"* ]]; then
  manifest=$(cat)
  printf '%s\\n' "$manifest" >> "$STUB_ROOT/manifests.yaml"
  pod=$(printf '%s\\n' "$manifest" | sed -n 's/^  name: //p')
  [[ ! -e "$STUB_ROOT/pods/$pod" ]] || { echo "error: pod ja existe e nao pode ser alterado" >&2; exit 1; }
  touch "$STUB_ROOT/pods/$pod"
  exit 0
fi
if [[ "$args" == *"delete pod"* ]]; then
  [[ "$(cat "$STUB_ROOT/helper")" != stuck ]] || exit 1
  rm -f "$STUB_ROOT/pods/$5"
  exit 0
fi
if [[ "$args" == *" wait "* ]]; then [[ "$(cat "$STUB_ROOT/helper")" != never-ready ]] || exit 1; exit 0; fi
if [[ "$args" == *" get secret"* ]]; then echo "kind: Secret"; echo "data: {token: ${SENTINEL}}"; fi
exit 0
`,
      0o755,
    );
    mkdirSync(join(root, "fixtures"));
    mkdirSync(join(root, "faketar"));
    write(join(root, "fixtures/agent-files/hermes/skills/exemplo/SKILL.md"), "# skill de teste\n");
    write(join(root, "fixtures/agent-files/hermes/agents/exemplo.md"), "# agente de teste\n");
    for (const [variable, table] of [["API_DATABASE_PATH", "tasks"], ["AGENTS_DATABASE_PATH", "runs"], ["AUTH_DATABASE_PATH", "users"]]) {
      const db = new DatabaseSync(join(root, "fixtures", variable));
      db.exec(`CREATE TABLE ${table} (id TEXT); INSERT INTO ${table} VALUES ('linha-de-teste')`);
      db.close();
    }
    const memoryDir = join(root, "fixtures", "ai-memory-data");
    write(join(memoryDir, "pages/exemplo.md"), "# pagina de teste\n");
    execFileSync("tar", ["-C", memoryDir, "-cf", join(root, "fixtures/ai-memory.tar"), "."]);
    // O `docker run ... node -e` do ensaio, rodado com o node daqui na pasta que ele montaria em /restore.
    write(
      join(root, "bin/docker"),
      `#!/bin/bash
while [[ $# -gt 0 && "$1" != -v ]]; do shift; done
dir=\${2%:/restore}
echo "$3" >> "$STUB_ROOT/images.log"
shift 5
script=$1
shift
exec node -e "\${script//\\/restore\\//$dir\/}" "$@"
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("no pod com dois containers, a copia entra no container certo: o da API, o do auth ou o do pod auxiliar", () => {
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
    assert.ok(archived("api.sqlite"));
    // O agents.db mora no volume do pod da API: sai do mesmo pod, em outro arquivo do pacote.
    assert.ok(archived("agents.sqlite"));
    assert.ok(archived("auth.sqlite"));
    assert.deepEqual(helperCalls(result), []);
    assert.deepEqual(loose(), ENCRYPTED_ONLY, "nada em claro fica ao lado do pacote");
  });

  test("a copia que o script faz dentro do volume nasce so do usuario do servico", () => {
    // O `node -e` de verdade do backup.sh, com a pasta do volume trocada por uma daqui e a mascara comum.
    const script = readFileSync(join(HERE, "backup.sh"), "utf8").match(/env DB_VAR="\$variable" node -e '\n([\s\S]*?)\n {2}' \|\| return/)[1];
    const volume = mkdtempSync(join(root, "volume-"));
    const db = new DatabaseSync(join(volume, "api.sqlite"));
    db.exec("CREATE TABLE tasks (id TEXT)");
    db.close();
    const previous = process.umask(0o022);
    try {
      execFileSync("node", ["-e", script.replaceAll("/data/", `${volume}/`)], {
        env: { ...process.env, DB_VAR: "API_DATABASE_PATH", API_DATABASE_PATH: join(volume, "api.sqlite") },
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

  test("o pacote leva os bancos, os manifests e a configuracao, e nenhum Secret do cluster nem arquivo de credencial", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    const result = backup();
    assert.equal(result.status, 0, result.stderr);
    const stamp = newest();
    const files = everything();
    for (const name of ["api.sqlite", "agents.sqlite", "auth.sqlite"]) assert.ok(files.has(`backups/${stamp}/${name}`), name);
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

  /** Assina um pacote montado pelo teste, com o `node:crypto`. */
  const sign = (dir, passphrase = "segredo-de-teste") => {
    const salt = "0011223344556677";
    const key = pbkdf2Sync(passphrase, Buffer.from(salt, "hex"), 200_000, 32, "sha512");
    const mac = createHmac("sha256", key).update(readFileSync(join(dir, "bundle.tar.gz.enc"))).digest("hex");
    writeFileSync(join(dir, "bundle.tar.gz.enc.hmac"), `braid-hmac-v1 ${salt} ${mac}\n`);
  };

  /** O ensaio de restauracao (docs/runbook/restaurar-backup.md) sobre a pasta de um backup. */
  const rehearse = (dir, { passphrase = "private/backup-passphrase", options = [] } = {}) => {
    const temporary = mkdtempSync(join(root, "tmp-"));
    rmSync(join(root, "images.log"), { force: true });
    for (const script of ["restore-check.sh", "backup-lib.sh"]) write(join(root, script), readFileSync(join(HERE, script), "utf8").replaceAll("/opt/braid", box));
    const run = spawnSync("bash", [join(root, "restore-check.sh"), ...options, dir], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, TMPDIR: temporary, BACKUP_PASSPHRASE_FILE: join(box, passphrase) },
    });
    const images = existsSync(join(root, "images.log")) ? readFileSync(join(root, "images.log"), "utf8").trim() : "";
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, images, left: readdirSync(temporary) };
  };

  test("o ensaio de restauracao abre o pacote novo, confere os tres bancos e apaga o que abriu", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const copy = mkdtempSync(join(root, "copia-"));
    // Fora da pasta em que nasceu, como o pacote baixado para outra maquina: o .sha256 guarda o caminho antigo.
    for (const file of ENCRYPTED_ONLY) writeFileSync(join(copy, file), readFileSync(join(destination(), file)));
    for (const dir of [destination(), copy]) {
      const result = rehearse(dir);
      assert.equal(result.status, 0, result.stderr);
      for (const name of ["api", "agents", "auth"]) assert.match(result.stdout, new RegExp(`${name}\\.sqlite: ok, 1 tabela, 1 linha`));
      assert.match(result.stdout, new RegExp(`Release do pacote: ${"a".repeat(40)}`));
      assert.equal(result.images, `braid-api:${"a".repeat(40)}`);
      assert.doesNotMatch(result.stderr, /credenciais/);
      assert.deepEqual(result.left, [], "nada aberto fica em disco");
    }
  });

  test("ensaio de um pacote alterado, de um banco que falta ou de um arquivo que nao e banco: falha e nao deixa nada", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const package_ = join(destination(), "bundle.tar.gz.enc");
    const bytes = readFileSync(package_);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(package_, bytes);
    const changed = rehearse(destination());
    assert.equal(changed.status, 1);
    assert.match(changed.stderr, /nao confere com o \.sha256/);
    assert.deepEqual(changed.left, []);

    assert.equal(backup({ real: true, api: "down", helper: "empty" }).status, 0);
    const missing = rehearse(destination());
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /falta api\.sqlite/);
    assert.deepEqual(missing.left, []);

  });

  test("ensaio de um pacote antigo, que levava segredos: passa e avisa", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const stamp = newest();
    const open = mkdtempSync(join(root, "antigo-"));
    execFileSync("bash", ["-c", 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$0" -in "$1" | tar -xzf - -C "$2"',
      join(box, "private/backup-passphrase"), join(destination(), "bundle.tar.gz.enc"), open]);
    write(join(open, "backups", stamp, "timeline-secrets.yaml"), "kind: Secret\n");
    const dir = mkdtempSync(join(root, "velho-"));
    execFileSync("bash", ["-c", 'tar -C "$1" -czf - . | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass "file:$0" -out "$2/bundle.tar.gz.enc" && cd "$2" && sha256sum bundle.tar.gz.enc > bundle.tar.gz.enc.sha256',
      join(box, "private/backup-passphrase"), open, dir]);
    const result = rehearse(dir, { options: ["--copia-sem-assinatura"] });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /pacote antigo, com credenciais/);
  });

  test("o ensaio recusa um agent-files.tar com atalho ou com caminho fora da pasta", () => {
    for (const [kind, message] of [["link", /atalhos/], ["outside", /entradas fora da pasta/]]) {
      rmSync(join(box, "backups"), { recursive: true, force: true });
      assert.equal(backup({ real: true }).status, 0);
      const stamp = newest();
      const open = mkdtempSync(join(root, "aberto-"));
      execFileSync("bash", ["-c", 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$0" -in "$1" | tar -xzf - -C "$2"',
        join(box, "private/backup-passphrase"), join(destination(), "bundle.tar.gz.enc"), open]);
      const folder = mkdtempSync(join(root, "pasta-"));
      write(join(folder, "agent-files/hermes/x.md"), "x\n");
      const tar = join(open, "backups", stamp, "agent-files.tar");
      if (kind === "link") {
        symlinkSync("/etc/passwd", join(folder, "agent-files/atalho"));
        execFileSync("tar", ["-C", folder, "-cf", tar, "agent-files"]);
      } else {
        execFileSync("tar", ["-P", "-cf", tar, join(folder, "agent-files/hermes/x.md")]);
      }
      const dir = mkdtempSync(join(root, "alterado-"));
      execFileSync("bash", ["-c", 'tar -C "$1" -czf - . | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass "file:$0" -out "$2/bundle.tar.gz.enc" && cd "$2" && sha256sum bundle.tar.gz.enc > bundle.tar.gz.enc.sha256',
        join(box, "private/backup-passphrase"), open, dir]);
      sign(dir);
      const result = rehearse(dir);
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
    const result = backup({ api: "down", helper: "empty" });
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
    assert.deepEqual(filesFrom(), ["deploy/api"]);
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

  for (const files of ["broken", "cut"]) {
    test(`copia da pasta das skills ${files}: o backup para e nada fica em claro`, () => {
      const result = backup({ files });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Backup da pasta de skills e agentes falhou/);
      assert.deepEqual(loose(), []);
    });
  }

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
    assert.deepEqual(filesFrom(), ["pod/backup-api"]);
    assert.match(result.manifests, /name: AGENT_FILES_DIR, value: "\/data\/agent-files"/);
    assert.deepEqual(result.pods, []);
    assert.equal(agentFilesListing()?.includes("agent-files/hermes/skills/exemplo/SKILL.md"), true);
  });

  test("o ensaio de restauracao confere a pasta das skills e avisa quando o pacote nao a tem", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const complete = rehearse(destination());
    assert.equal(complete.status, 0, complete.stderr);
    assert.match(complete.stdout, /agent-files\.tar: 2 arquivo\(s\)/);
    assert.doesNotMatch(complete.stderr, /agent-files/);

    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true, files: "absent" }).status, 0);
    const without = rehearse(destination());
    assert.equal(without.status, 0, without.stderr);
    assert.match(without.stderr, /AVISO: o pacote nao tem a pasta das skills e dos agentes/);
  });

  test("o pacote leva o volume do ai-memory; quando o ai-memory nao existe, avisa e segue", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    const withMemory = backup();
    assert.equal(withMemory.status, 0, withMemory.stderr);
    const stamp = newest();
    assert.ok(everything().has(`backups/${stamp}/ai-memory.tar`));
    const checked = rehearse(destination());
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(checked.stdout, /ai-memory\.tar: 1 arquivo\(s\)/);

    rmSync(join(box, "backups"), { recursive: true, force: true });
    const without = backup({ memory: "absent" });
    assert.equal(without.status, 0, without.stderr);
    assert.match(without.stderr, /O ai-memory ainda nao esta instalado/);
    assert.equal(everything().has(`backups/${newest()}/ai-memory.tar`), false);
  });

  test("mudar um byte do pacote e refazer o .sha256 ainda e recusado na autenticacao, antes de decifrar", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const file = join(destination(), "bundle.tar.gz.enc");
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
    writeFileSync(`${file}.sha256`, execFileSync("sha256sum", [file]));
    const result = rehearse(destination());
    assert.equal(result.status, 1);
    assert.match(result.stderr, /autenticacao \(HMAC\) antes de decifrar/);
    assert.doesNotMatch(result.stderr, /Nao consegui abrir/);
    assert.deepEqual(result.left, []);
  });

  test("o proprio backup abre e confere o pacote; banco invalido faz o backup falhar sem deixar pacote", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    const file = join(root, "fixtures", "API_DATABASE_PATH");
    const saved = readFileSync(file);
    writeFileSync(file, "isto nao e um banco SQLite");
    try {
      const result = backup();
      assert.equal(result.status, 1);
      assert.match(result.stderr, /nao passou na propria conferencia/);
      assert.deepEqual(loose(), []);
    } finally {
      writeFileSync(file, saved);
    }
  });


  test("o backup de deploy e marcado para a retencao diaria nunca apagar um deploy recente", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    const result = backup({ reason: "deploy" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(join(destination(), ".deploy")), true);
    assert.equal(backup().status, 0);
    assert.equal(existsSync(join(destination(), ".deploy")), false);
  });

  /** A assinatura esperada de um pacote, calculada pelo `node:crypto`, que nao tem nada em comum com o roteiro. */
  const expectedSignature = (dir, passphrase) => {
    const [format, salt] = readFileSync(join(dir, "bundle.tar.gz.enc.hmac"), "utf8").trim().split(" ");
    const key = pbkdf2Sync(passphrase, Buffer.from(salt, "hex"), 200_000, 32, "sha512");
    return `${format} ${salt} ${createHmac("sha256", key).update(readFileSync(join(dir, "bundle.tar.gz.enc"))).digest("hex")}`;
  };

  test("a assinatura sai do conteudo do arquivo da passphrase: outra passphrase, outra assinatura", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    const signature = readFileSync(join(destination(), "bundle.tar.gz.enc.hmac"), "utf8").trim();
    assert.equal(signature, expectedSignature(destination(), "segredo-de-teste"));
    assert.notEqual(signature, expectedSignature(destination(), "outra-passphrase"));
    // A quebra de linha que o editor poe no fim do arquivo nao muda a chave, como no `-pass file:` da cifra.
    write(join(box, "private/sem-quebra"), "segredo-de-teste");
    assert.equal(rehearse(destination(), { passphrase: "private/sem-quebra" }).status, 0);
  });

  test("pacote adulterado e reassinado sem a passphrase e recusado antes de decifrar", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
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
      assert.deepEqual(result.left, []);
    }
  });

  test("sem assinatura o pacote e recusado; a opcao para copias antigas e explicita", () => {
    rmSync(join(box, "backups"), { recursive: true, force: true });
    assert.equal(backup({ real: true }).status, 0);
    rmSync(join(destination(), "bundle.tar.gz.enc.hmac"));
    const refused = rehearse(destination());
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /sem assinatura/);
    assert.deepEqual(refused.left, []);
    const allowed = rehearse(destination(), { options: ["--copia-sem-assinatura"] });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.match(allowed.stderr, /AVISO: .*sem assinatura/);
  });

});
