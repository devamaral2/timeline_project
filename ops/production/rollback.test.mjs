// Roda o rollback-data.sh de verdade com um kubectl de mentira: cada volume e uma pasta, o `exec` num pod auxiliar roda o mesmo
// comando na pasta do volume, e o node, o git, o sha256sum e o sqlite sao os de verdade. Os "commits" sao de um repositorio
// descartavel com as pastas de migrations do monorepo. Cobre a volta dos tres bancos migrados: so com os tres conferidos contra
// as migrations do commit de volta, sem apagar nada, e a recusa de tocar em app no ar ou em copia que a imagem antiga recusaria.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// O que cada banco guarda em schema_migrations na release de volta (OLD) e na que foi publicada (NEW).
const OLD_NAMES = {
  "api.sqlite": ["0001_inicio.sql", "0002_tarefas.sql"],
  "agents.sqlite": ["0001_runs.sql"],
  "auth.sqlite": ["0001_usuarios.sql", "0002_chaves.sql"],
};
const NEW_NAMES = {
  "api.sqlite": [...OLD_NAMES["api.sqlite"], "0003_nova.sql"],
  "agents.sqlite": [...OLD_NAMES["agents.sqlite"], "0002_nova.sql"],
  "auth.sqlite": [...OLD_NAMES["auth.sqlite"], "0003_nova.sql"],
};
const DIRECTORIES = { "api.sqlite": "packages/domain/migrations", "agents.sqlite": "packages/agents/migrations", "auth.sqlite": "apps/auth/migrations" };
const VOLUME_OF = { "api.sqlite": "api-data", "agents.sqlite": "api-data", "auth.sqlite": "auth-data" };

describe("rollback-data.sh com kubectl de mentira", () => {
  let root;
  let box; // o "/opt/braid"
  let repository;
  let OLD;

  const write = (path, content, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (mode) chmodSync(path, mode);
  };
  const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const volume = (claim, file = "") => join(root, "volumes", claim, file);
  const git = (...args) => execFileSync("git", ["-C", repository, ...args], { encoding: "utf8" }).trim();

  /** Um banco SQLite de verdade, com o registro de migrations e uma linha que diz de qual versao ele e. */
  const database = (path, names, label) => {
    mkdirSync(dirname(path), { recursive: true });
    rmSync(path, { force: true });
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL)");
    for (const name of names) db.prepare("INSERT INTO schema_migrations (name, checksum) VALUES (?, 'x')").run(name);
    db.exec("CREATE TABLE marca (valor TEXT)");
    db.prepare("INSERT INTO marca (valor) VALUES (?)").run(label);
    db.close();
  };
  const label = (path) => {
    const db = new DatabaseSync(path, { readOnly: true });
    const { valor } = db.prepare("SELECT valor FROM marca").get();
    db.close();
    return valor;
  };

  /**
   * Volumes como depois de uma release com migrations (bancos NEW, com -wal e -shm de um desligamento sujo, e a copia
   * `antes-de` que o proprio volume guarda) e uma pasta de copias de antes dela (OLD, a menos de `source`).
   */
  const setup = ({ running = false, source = {}, missing = [], cut = false } = {}) => {
    for (const path of ["calls.log", "manifests.yaml", "pods", "running", "cut", "volumes", "banks"]) rmSync(join(root, path), { recursive: true, force: true });
    mkdirSync(join(root, "pods"));
    for (const [file, names] of Object.entries(NEW_NAMES)) {
      database(volume(VOLUME_OF[file], file), names, `atual de ${file}`);
      write(volume(VOLUME_OF[file], `${file}-wal`), "wal velho");
      write(volume(VOLUME_OF[file], `${file}-shm`), "shm velho");
    }
    write(volume("api-data", "api.sqlite.antes-de-0003_nova.sqlite"), "copia do proprio volume");
    for (const [file, names] of Object.entries(OLD_NAMES)) {
      if (missing.includes(file)) continue;
      database(join(root, "banks", file), source[file] ?? names, `anterior de ${file}`);
    }
    if (running) write(join(root, "running"), "pod/api-0");
    if (cut) write(join(root, "cut"), "");
  };

  /** O modo de um arquivo ou pasta do volume, em octal. */
  const mode = (path) => (statSync(path).mode & 0o777).toString(8);

  const run = (args = [join(root, "banks"), OLD], env = {}) => {
    const result = spawnSync("bash", [join(root, "rollback-data.sh"), ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, BRAID_SRC: repository, ...env },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls: read(join(root, "calls.log")).split("\n").filter(Boolean),
      manifests: read(join(root, "manifests.yaml")),
      pods: readdirSync(join(root, "pods")),
    };
  };

  /** O que cada volume tem, sem as pastas `guardado-*`. */
  const untouched = () =>
    Object.fromEntries(Object.entries(VOLUME_OF).map(([file, claim]) => [file, label(volume(claim, file))]));
  const guarded = (claim) => readdirSync(volume(claim)).filter((name) => name.startsWith("guardado-"));

  let umask;
  after(() => process.umask(umask));
  before(() => {
    // A mascara comum, que deixaria as copias legiveis por outros: o modo tem de sair do proprio script.
    umask = process.umask(0o022);
    root = mkdtempSync(join(tmpdir(), "rollback-"));
    box = join(root, "opt/braid");
    repository = join(root, "src");
    write(join(box, "env.sh"), "export DOMAIN=x.test\n");
    write(join(root, "rollback-data.sh"), readFileSync(join(HERE, "rollback-data.sh"), "utf8").replaceAll("/opt/braid", box));

    // O repositorio: o commit OLD tem as migrations da release de volta; o seguinte, as da publicada.
    mkdirSync(repository);
    git("init", "-q");
    git("config", "user.email", "teste@exemplo.test");
    git("config", "user.name", "teste");
    for (const [file, names] of Object.entries(OLD_NAMES)) for (const name of names) write(join(repository, DIRECTORIES[file], name), `-- ${name}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "release de volta");
    OLD = git("rev-parse", "HEAD");
    for (const [file, names] of Object.entries(NEW_NAMES)) for (const name of names) write(join(repository, DIRECTORIES[file], name), `-- ${name}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "release publicada");

    write(
      join(root, "bin/kubectl"),
      `#!/bin/bash
echo "$*" | head -n 1 >> "$STUB_ROOT/calls.log"
args=("$@")
all="$*"
if [[ "$all" == *"get pods"* ]]; then [[ ! -e "$STUB_ROOT/running" ]] || cat "$STUB_ROOT/running"; exit 0; fi
if [[ "$all" == *"apply -f -"* ]]; then
  manifest=$(cat)
  printf '%s\\n' "$manifest" >> "$STUB_ROOT/manifests.yaml"
  pod=$(sed -n 's/^  name: \\(rollback-.*\\)$/\\1/p' <<<"$manifest")
  sed -n 's/.*claimName: \\([a-z-]*\\).*/\\1/p' <<<"$manifest" > "$STUB_ROOT/pods/$pod"
  exit 0
fi
if [[ "$all" == *"delete pod"* ]]; then rm -f "$STUB_ROOT/pods/\${args[4]}"; exit 0; fi
if [[ "$all" == *" wait "* ]]; then exit 0; fi
if [[ "$all" == *" exec "* ]]; then
  pod=$(grep -oE 'pod/rollback-[a-z]+' <<<"$all" | head -1)
  claim=$(cat "$STUB_ROOT/pods/\${pod#pod/}") || exit 1
  volume="$STUB_ROOT/volumes/$claim/"
  for i in "\${!args[@]}"; do [[ "\${args[$i]}" != "--" ]] || break; done
  command=("\${args[@]:$((i + 1))}")
  if [[ "\${command[0]}" == sh ]]; then
    script=\${command[2]//\\/data\\//$volume}
    if [[ -e "$STUB_ROOT/cut" && "$script" == *"cat >"* ]]; then head -c 4 | bash -c "$script"; else bash -c "$script"; fi
    exit
  fi
  mapped=()
  for argument in "\${command[@]}"; do mapped+=("\${argument/#\\/data\\//$volume}"); done
  exec "\${mapped[@]}"
fi
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("volta os tres bancos: o atual, o -wal e o -shm vao para guardado-*, nada e apagado, e os pods saem", () => {
    setup();
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(untouched(), {
      "api.sqlite": "anterior de api.sqlite",
      "agents.sqlite": "anterior de agents.sqlite",
      "auth.sqlite": "anterior de auth.sqlite",
    });
    for (const claim of ["api-data", "auth-data"]) assert.equal(guarded(claim).length, 1);
    const [stamp] = guarded("api-data");
    const [authStamp] = guarded("auth-data");
    // Antes de abrir qualquer banco guardado: abri-lo mexe no -wal solto.
    assert.equal(read(volume("api-data", `${stamp}/api.sqlite-wal`)), "wal velho");
    assert.equal(read(volume("auth-data", `${authStamp}/auth.sqlite-shm`)), "shm velho");
    assert.equal(label(volume("api-data", `${stamp}/api.sqlite`)), "atual de api.sqlite");
    assert.equal(label(volume("api-data", `${stamp}/agents.sqlite`)), "atual de agents.sqlite");
    assert.equal(label(volume("auth-data", `${authStamp}/auth.sqlite`)), "atual de auth.sqlite");
    // O banco restaurado e o que foi guardado sao so do usuario do servico.
    for (const [file, claim] of Object.entries(VOLUME_OF)) assert.equal(mode(volume(claim, file)), "600", file);
    assert.equal(mode(volume("api-data", stamp)), "700");
    for (const name of readdirSync(volume("api-data", stamp))) assert.equal(mode(volume("api-data", `${stamp}/${name}`)), "600", name);
    // Nenhum -wal ou -shm velho ao lado do banco restaurado, que o sqlite aplicaria por cima dele.
    assert.deepEqual(readdirSync(volume("api-data")).sort(), [stamp, "agents.sqlite", "api.sqlite", "api.sqlite.antes-de-0003_nova.sqlite"].sort());
    assert.deepEqual(readdirSync(volume("auth-data")).sort(), [authStamp, "auth.sqlite"].sort());
    assert.equal(read(volume("api-data", "api.sqlite.antes-de-0003_nova.sqlite")), "copia do proprio volume");
    assert.deepEqual(result.pods, []);
    assert.match(result.stdout, /api\.sqlite: integro, 2 migrations, a ultima e 0002_tarefas\.sql; todas conhecidas/);
    assert.match(result.stdout, /agents\.sqlite: integro, 1 migrations/);
    assert.match(result.stdout, /auth\.sqlite: integro, 2 migrations/);
    // Cada banco e aberto duas vezes: a copia antes da troca e o arquivo no lugar dele depois.
    assert.equal(result.stdout.match(/: integro,/g).length, 6);
    // Com a imagem da release de volta e sem privilegio; o script nao mexe em Deployment nenhum.
    assert.match(result.manifests, new RegExp(`image: "braid-api:${OLD}"`));
    assert.match(result.manifests, /runAsUser: 1000/);
    assert.deepEqual(result.calls.filter((call) => /\b(scale|rollout|patch|edit|set image)\b/.test(call)), []);
  });

  test("repetir depois de restaurado nao muda nem guarda mais nada", () => {
    setup();
    assert.equal(run().status, 0);
    for (const claim of ["api-data", "auth-data"]) for (const name of guarded(claim)) rmSync(volume(claim, name), { recursive: true });
    const again = run();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /api\.sqlite ja esta como a copia no volume api-data/);
    assert.deepEqual([...guarded("api-data"), ...guarded("auth-data")], []);
    assert.equal(untouched()["api.sqlite"], "anterior de api.sqlite");
  });

  test("API ou auth ainda no ar: recusa sem criar pod nem tocar em banco", () => {
    setup({ running: true });
    const before = untouched();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ainda tem pod/);
    assert.equal(result.manifests, "");
    assert.deepEqual(untouched(), before);
  });

  test("uma copia com migration que a release de volta nao conhece: para antes de trocar qualquer banco, dos tres", () => {
    // O auth esta correto, mas o agents.sqlite e de depois da release; nenhum dos tres e trocado.
    setup({ source: { "agents.sqlite": NEW_NAMES["agents.sqlite"] } });
    const before = untouched();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /agents\.sqlite tem migration que a release .* nao conhece \(0002_nova\.sql\)/);
    assert.match(result.stderr, /a imagem anterior o recusaria/);
    assert.deepEqual(untouched(), before);
    assert.deepEqual([...guarded("api-data"), ...guarded("auth-data")], []);
    assert.deepEqual(readdirSync(volume("api-data")).filter((name) => name.endsWith(".rollback")), [], "a copia de passagem sai");
    assert.deepEqual(readdirSync(volume("auth-data")).filter((name) => name.endsWith(".rollback")), []);
    assert.deepEqual(result.pods, []);
  });

  test("o auth fora de lugar tambem para antes de mexer no volume da API", () => {
    setup({ source: { "auth.sqlite": NEW_NAMES["auth.sqlite"] } });
    const before = untouched();
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /auth\.sqlite tem migration que a release .* nao conhece \(0003_nova\.sql\)/);
    assert.deepEqual(untouched(), before);
    assert.deepEqual(guarded("api-data"), []);
  });

  test("arquivo que nao e banco, banco sem registro de migrations e transferencia cortada: param sem trocar nada", () => {
    setup();
    write(join(root, "banks/api.sqlite"), "isto nao e um banco\n");
    const before = untouched();
    const notDatabase = run();
    assert.equal(notDatabase.status, 1);
    assert.match(notDatabase.stderr, /api\.sqlite nao abriu como banco do app/);
    assert.deepEqual(untouched(), before);

    setup();
    const empty = new DatabaseSync(join(root, "banks/agents.sqlite"));
    empty.exec("DROP TABLE schema_migrations");
    empty.close();
    const unregistered = run();
    assert.equal(unregistered.status, 1);
    assert.match(unregistered.stderr, /agents\.sqlite nao abriu como banco do app/);

    setup({ cut: true });
    const cut = run();
    assert.equal(cut.status, 1);
    assert.match(cut.stderr, /chegou diferente ao volume api-data/);
    assert.deepEqual(untouched(), before);
    assert.deepEqual(readdirSync(volume("api-data")).filter((name) => name.endsWith(".rollback")), []);
  });

  test("falta um dos tres bancos, commit invalido ou fora do clone: recusa sem criar pod", () => {
    setup({ missing: ["auth.sqlite"] });
    const missing = run();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Falta auth\.sqlite/);
    assert.equal(missing.manifests, "");

    setup();
    assert.equal(run([join(root, "banks"), "abc"]).status, 2);
    const unknown = run([join(root, "banks"), "f".repeat(40)]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /nao esta no clone/);
    assert.equal(unknown.manifests, "");
  });

  test("as pastas de migrations que o script le existem no repositorio de verdade, e as dos bancos que cada volume guarda batem", () => {
    const script = readFileSync(join(HERE, "rollback-data.sh"), "utf8");
    for (const [file, directory] of Object.entries(DIRECTORIES)) {
      assert.match(script, new RegExp(`"${file.replace(".", "\\.")} ${VOLUME_OF[file].replace("-data", "")} ${directory}"`));
      assert.ok(readdirSync(join(HERE, "../..", directory)).some((name) => /^\d{4}_.+\.sql$/.test(name)), `${directory} sem migrations`);
    }
  });
});
