// Roda o restore-data.sh de verdade com um kubectl de mentira: cada volume e uma pasta, e o `exec` num pod auxiliar roda o
// mesmo comando na pasta do volume que o pod montou. Cobre o que um cluster novo precisa: os volumes antes do app, os
// bancos identicos ao do pacote, e a recusa de tocar num cluster ou num volume que ja tem dados.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { podOf } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(HERE, "apps.template.yaml");
const SHA = "b".repeat(40);
const BANKS = { "api.sqlite": "api-data", "agents.sqlite": "api-data", "auth.sqlite": "auth-data" };

describe("restore-data.sh com kubectl de mentira", () => {
  let root;
  let box; // o "/opt/braid"

  const write = (path, content, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    if (mode) chmodSync(path, mode);
  };
  const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const volume = (claim, file = "") => join(root, "volumes", claim, file);

  /**
   * O agent-files.tar de um pacote. `ok`: a pasta como o backup a leva; `empty`: so a pasta; `outside`: uma entrada com caminho
   * absoluto; `link`: um atalho dentro da pasta.
   */
  const writeFolderArchive = (target, kind) => {
    const source = mkdtempSync(join(root, "pasta-"));
    mkdirSync(join(source, "agent-files"));
    if (kind !== "empty") {
      write(join(source, "agent-files/hermes/skills/exemplo/SKILL.md"), "# skill de teste\n");
      write(join(source, "agent-files/hermes/agents/exemplo.md"), "# agente de teste\n");
    }
    if (kind === "link") symlinkSync("/etc/passwd", join(source, "agent-files/atalho"));
    if (kind === "outside") {
      write(join(source, "fora.md"), "fora\n");
      execFileSync("tar", ["-P", "-cf", target, join(source, "fora.md")]);
    } else {
      execFileSync("tar", ["-C", source, "-cf", target, "agent-files"]);
    }
  };
  const FOLDER = ["agent-files", "agent-files/hermes", "agent-files/hermes/agents", "agent-files/hermes/agents/exemplo.md", "agent-files/hermes/skills", "agent-files/hermes/skills/exemplo", "agent-files/hermes/skills/exemplo/SKILL.md"];
  const listVolume = (claim) =>
    readdirSync(volume(claim), { recursive: true }).map((entry) => `${entry}`).filter((entry) => entry.startsWith("agent-files")).sort();

  /** O volume do ai-memory de um pacote (ADR 0085): o tar de /data com um arquivo de exemplo. */
  const writeMemoryArchive = (target) => {
    const source = mkdtempSync(join(root, "memoria-"));
    write(join(source, "pages/exemplo.md"), "# memoria de teste\n");
    execFileSync("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-C", source, "-cf", target, "."]);
  };

  /** Uma pasta de bancos como a de um pacote aberto. `deployed`: o app ja existe. `cut`: a transferencia chega pela metade. */
  const restore = ({ banks = Object.keys(BANKS), deployed = false, cut = false, keep = false, folder = null, memory = null, sqlite = false } = {}) => {
    for (const path of ["calls.log", "manifests.yaml", "deployed", "cut", "pods", "banks", ...(keep ? [] : ["volumes"])]) {
      rmSync(join(root, path), { recursive: true, force: true });
    }
    for (const claim of new Set(Object.values(BANKS))) mkdirSync(volume(claim), { recursive: true });
    mkdirSync(join(root, "pods"));
    mkdirSync(join(root, "banks"));
    for (const file of banks) {
      if (sqlite) {
        const db = new DatabaseSync(join(root, "banks", file));
        db.exec(`CREATE TABLE dados (id TEXT); INSERT INTO dados VALUES ('conteudo de ${file}')`);
        db.close();
      } else {
        write(join(root, "banks", file), `conteudo de ${file}\n`);
      }
    }
    if (folder) writeFolderArchive(join(root, "banks", "agent-files.tar"), folder);
    if (memory) {
      mkdirSync(volume("ai-memory-data"), { recursive: true });
      writeMemoryArchive(join(root, "banks", "ai-memory.tar"));
    }
    if (deployed) write(join(root, "deployed"), "");
    if (cut) write(join(root, "cut"), cut === "folder" ? "folder" : "tudo");
    const run = spawnSync("bash", [join(root, "restore-data.sh"), join(root, "banks")], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, STUB_ROOT: root, RESTORE_TEMPLATE: TEMPLATE },
    });
    return {
      status: run.status,
      stdout: run.stdout,
      stderr: run.stderr,
      calls: read(join(root, "calls.log")).split("\n").filter(Boolean),
      manifests: read(join(root, "manifests.yaml")),
      pods: readdirSync(join(root, "pods")),
    };
  };

  let umask;
  after(() => process.umask(umask));
  before(() => {
    // A mascara comum, que deixaria os bancos legiveis por outros: o modo tem de sair do proprio script.
    umask = process.umask(0o022);
    root = mkdtempSync(join(tmpdir(), "restore-"));
    box = join(root, "opt/braid");
    write(join(box, "env.sh"), "export DOMAIN=x.test\n");
    write(join(box, "release.env"), `export SHA=${SHA}\n`);
    write(join(root, "restore-data.sh"), readFileSync(join(HERE, "restore-data.sh"), "utf8").replaceAll("/opt/braid", box));
    write(
      join(root, "bin/kubectl"),
      `#!/bin/bash
echo "$*" | head -n 1 >> "$STUB_ROOT/calls.log"
args="$*"
if [[ "$args" == *"get nodes"* ]]; then echo 203.0.113.7; exit 0; fi
if [[ "$args" == *endpointslices*addresses* ]]; then echo 10.0.0.5; exit 0; fi
if [[ "$args" == *endpointslices*ports* ]]; then echo 6443; exit 0; fi
if [[ "$args" == *"get deployment"* ]]; then [[ ! -e "$STUB_ROOT/deployed" ]] || echo "deployment.apps/api"; exit 0; fi
if [[ "$args" == *"apply -f -"* ]]; then
  manifest=$(cat)
  printf '%s\\n' "$manifest" >> "$STUB_ROOT/manifests.yaml"
  pod=$(sed -n 's/^  name: \\(restore-.*\\)$/\\1/p' <<<"$manifest")
  [[ -z "$pod" ]] || sed -n 's/.*claimName: \\([a-z-]*\\).*/\\1/p' <<<"$manifest" > "$STUB_ROOT/pods/$pod"
  exit 0
fi
if [[ "$args" == *"delete pod"* ]]; then rm -f "$STUB_ROOT/pods/$5"; exit 0; fi
if [[ "$args" == *" exec "* ]]; then
  pod=$(grep -oE 'pod/restore-[a-z]+' <<<"$args" | head -1)
  claim=$(cat "$STUB_ROOT/pods/\${pod#pod/}") || exit 1
  script=\${!#}
  script=\${script//\\/data\\//$STUB_ROOT\\/volumes\\/$claim\\/}
  if [[ -e "$STUB_ROOT/cut" && ( "$script" == *"tar -xf"* || ( "$script" == *"cat >"* && "$(cat "$STUB_ROOT/cut")" == tudo ) ) ]]; then head -c 4 | bash -c "$script"; else bash -c "$script"; fi
  exit
fi
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("cluster novo: cria a rede e os volumes, poe os tres bancos identicos, sem -wal nem -shm velho, e apaga os pods", () => {
    for (const claim of ["api-data", "auth-data"]) mkdirSync(volume(claim), { recursive: true });
    write(volume("api-data", "api.sqlite-wal"), "velho");
    write(volume("auth-data", "auth.sqlite-shm"), "velho");
    const result = restore({ keep: true });
    assert.equal(result.status, 0, result.stderr);
    for (const [file, claim] of Object.entries(BANKS)) assert.equal(read(volume(claim, file)), `conteudo de ${file}\n`);
    for (const [file, claim] of Object.entries(BANKS)) assert.equal((statSync(volume(claim, file)).mode & 0o777).toString(8), "600", file);
    assert.deepEqual(readdirSync(volume("api-data")).sort(), ["agents.sqlite", "api.sqlite"]);
    assert.deepEqual(readdirSync(volume("auth-data")), ["auth.sqlite"]);
    assert.deepEqual(result.pods, []);
    // A rede do app antes de tudo (o pod auxiliar nasce sem rede), depois os dois volumes, e nenhum objeto que suba o app.
    const kinds = [...result.manifests.matchAll(/^kind: (\w+)$/gm)].map((match) => match[1]);
    assert.deepEqual(kinds.filter((kind) => kind !== "NetworkPolicy"), ["PersistentVolumeClaim", "PersistentVolumeClaim", "Pod", "Pod"]);
    assert.equal(kinds.indexOf("PersistentVolumeClaim"), kinds.lastIndexOf("NetworkPolicy") + 1);
    assert.match(result.manifests, /name: rede-nega-tudo/);
    for (const claim of ["api-data", "auth-data"]) assert.match(result.manifests, new RegExp(`name: ${claim}\\b`));
    assert.match(result.manifests, new RegExp(`image: "braid-api:${SHA}"`));
    assert.match(result.manifests, /runAsUser: 1000/);
  });

  test("os arquivos vao para os caminhos que o manifesto de producao da a cada servico", () => {
    for (const [app, variable, file] of [["api", "API_DATABASE_PATH", "api.sqlite"], ["api", "AGENTS_DATABASE_PATH", "agents.sqlite"], ["auth", "AUTH_DATABASE_PATH", "auth.sqlite"]]) {
      assert.equal(podOf("apps.template.yaml", app).containers.find((each) => each.name === app).env[variable], `/data/${file}`);
    }
  });

  test("o app ja existe no cluster: recusa sem criar nada", () => {
    const result = restore({ deployed: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ja existe neste cluster/);
    assert.equal(result.manifests, "");
  });

  test("um volume que ja tem um banco diferente nao e substituido; um identico e pulado", () => {
    assert.equal(restore().status, 0);
    const again = restore({ keep: true });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /api\.sqlite ja esta no volume/);

    write(volume("api-data", "api.sqlite"), "dados novos\n");
    const refused = restore({ keep: true });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ja tem um api\.sqlite diferente/);
    assert.equal(read(volume("api-data", "api.sqlite")), "dados novos\n");
    assert.deepEqual(refused.pods, []);
  });

  test("transferencia pela metade: para, sem deixar o banco no lugar", () => {
    const result = restore({ cut: true });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /chegou diferente/);
    assert.equal(existsSync(volume("api-data", "api.sqlite")), false);
    assert.deepEqual(result.pods, []);
  });

  test("banco que o pacote nao tem: avisa e restaura os outros; pacote sem banco nenhum: recusa", () => {
    const partial = restore({ banks: ["api.sqlite", "auth.sqlite"] });
    assert.equal(partial.status, 0, partial.stderr);
    assert.match(partial.stderr, /sem agents\.sqlite/);
    assert.equal(existsSync(volume("api-data", "agents.sqlite")), false);

    const empty = restore({ banks: [] });
    assert.equal(empty.status, 1);
    assert.equal(empty.manifests, "");
  });
  test("a pasta das skills e dos agentes volta para o volume da API, sem sobra, e o pod auxiliar sai", () => {
    const result = restore({ folder: "ok" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(listVolume("api-data"), FOLDER);
    assert.equal(read(volume("api-data", "agent-files/hermes/skills/exemplo/SKILL.md")), "# skill de teste\n");
    assert.deepEqual(readdirSync(volume("api-data")).sort(), ["agent-files", "agents.sqlite", "api.sqlite"]);
    assert.deepEqual(readdirSync(volume("auth-data")), ["auth.sqlite"]);
    assert.deepEqual(result.pods, []);
    assert.match(result.stdout, /A pasta agent-files foi restaurada no volume api-data/);
  });

  test("repetir com a pasta ja restaurada nao muda nada; uma pasta diferente no volume nao e substituida nem mesclada", () => {
    assert.equal(restore({ folder: "ok" }).status, 0);
    const again = restore({ folder: "ok", keep: true });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /A pasta agent-files ja esta no volume api-data/);
    assert.deepEqual(listVolume("api-data"), FOLDER);

    write(volume("api-data", "agent-files/hermes/skills/outra/SKILL.md"), "nova\n");
    const refused = restore({ folder: "ok", keep: true });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ja tem uma pasta agent-files diferente/);
    assert.equal(read(volume("api-data", "agent-files/hermes/skills/outra/SKILL.md")), "nova\n");
    assert.deepEqual(refused.pods, []);
  });

  test("pasta vazia no volume e preenchida; pasta vazia no pacote cria a pasta vazia", () => {
    assert.equal(restore().status, 0);
    mkdirSync(volume("api-data", "agent-files"), { recursive: true });
    const filled = restore({ folder: "ok", keep: true });
    assert.equal(filled.status, 0, filled.stderr);
    assert.deepEqual(listVolume("api-data"), FOLDER);

    const empty = restore({ folder: "empty" });
    assert.equal(empty.status, 0, empty.stderr);
    assert.deepEqual(listVolume("api-data"), ["agent-files"]);
  });

  test("pasta cortada no caminho: nada fica no lugar, nem a pasta de passagem", () => {
    const result = restore({ folder: "ok", cut: "folder" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /chegou cortada/);
    assert.deepEqual(readdirSync(volume("api-data")).sort(), ["agents.sqlite", "api.sqlite"]);
    assert.deepEqual(result.pods, []);
  });

  for (const folder of ["outside", "link"]) {
    test(`pacote com ${folder === "link" ? "atalho" : "entrada fora da pasta"} no agent-files.tar: recusa sem gravar a pasta`, () => {
      const result = restore({ folder });
      assert.equal(result.status, 1);
      assert.match(result.stderr, folder === "link" ? /atalhos/ : /entradas fora da pasta/);
      assert.deepEqual(listVolume("api-data"), []);
      assert.deepEqual(result.pods, []);
    });
  }

  test("pacote de antes de a pasta entrar no backup: avisa e restaura os bancos", () => {
    const result = restore();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /sem agent-files\.tar; a pasta das skills e dos agentes comeca vazia/);
    assert.deepEqual(listVolume("api-data"), []);
  });

  test("o volume do ai-memory volta para ai-memory-data; repetir nao muda e um volume com outros dados nao e substituido", () => {
    const result = restore({ memory: "ok" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(volume("ai-memory-data", "pages/exemplo.md")), "# memoria de teste\n");
    assert.match(read(volume("ai-memory-data", ".braid-restore-sha256")), /^[0-9a-f]{64}\n$/);
    assert.match(result.stdout, /O volume ai-memory-data foi restaurado/);
    assert.match(result.manifests, /kind: Namespace/);
    assert.match(result.manifests, /name: ai-memory-data/);
    assert.deepEqual(result.pods, []);

    const again = restore({ memory: "ok", keep: true });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /ja esta com este pacote do ai-memory/);

    rmSync(volume("ai-memory-data"), { recursive: true, force: true });
    mkdirSync(volume("ai-memory-data"), { recursive: true });
    write(volume("ai-memory-data", "outro.txt"), "outro\n");
    const refused = restore({ memory: "ok", keep: true });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ai-memory-data ja tem dados diferentes/);
    assert.equal(read(volume("ai-memory-data", "outro.txt")), "outro\n");
  });


  test("bancos SQLite de verdade: restaura os tres arquivos, abre e compara os dados", () => {
    const result = restore({ sqlite: true });
    assert.equal(result.status, 0, result.stderr);
    for (const [file, claim] of Object.entries(BANKS)) {
      const db = new DatabaseSync(volume(claim, file), { readOnly: true });
      try {
        assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok", file);
        assert.deepEqual(db.prepare("SELECT id FROM dados").all().map((row) => row.id), [`conteudo de ${file}`], file);
      } finally {
        db.close();
      }
    }
  });

});
