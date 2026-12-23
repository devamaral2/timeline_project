// Roda o restore-data.sh de verdade com um kubectl de mentira: cada volume e uma pasta, e o `exec` num pod auxiliar roda o
// mesmo comando na pasta do volume que o pod montou. Cobre o que um cluster novo precisa: os volumes antes do app, os
// bancos identicos ao do pacote, e a recusa de tocar num cluster ou num volume que ja tem dados.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
  const volume = (claim, file = "") => join(root, "vol", claim, file);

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

  /**
   * O ai-memory de um pacote (ADR 0085): o retrato do `ai-memory backup` (`ai-memory.tar.gz`) e o `raw/` ao lado. `bad`: o retrato
   * leva uma entrada fora do ai-memory; `rawOutside` e `rawLink`: o raw leva um caminho fora de `raw/` ou um atalho.
   */
  const writeMemoryArchive = (banks, kind) => {
    const source = mkdtempSync(join(root, "memoria-"));
    const db = new DatabaseSync(join(source, "db-memory.sqlite"));
    db.exec("CREATE TABLE pages (id TEXT); INSERT INTO pages VALUES ('a'), ('b')");
    db.close();
    mkdirSync(join(source, "snapshot/db"), { recursive: true });
    renameSync(join(source, "db-memory.sqlite"), join(source, "snapshot/db/memory.sqlite"));
    write(join(source, "snapshot/wiki/pagina.md"), "# memoria de teste\n");
    write(join(source, "snapshot/wiki/.git/config"), "[core]\n\tfsmonitor = executavel\n");
    write(join(source, "snapshot/config.toml"), "[llm]\n");
    if (kind === "bad") write(join(source, "snapshot/fora.txt"), "fora\n");
    // Os mesmos bytes a cada chamada (sem hora no tar nem no gzip): repetir a restauracao tem de reconhecer o mesmo pacote.
    const fixed = ["--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "--sort=name"];
    execFileSync("tar", [...fixed, "-cf", join(source, "snapshot.tar"), "-C", join(source, "snapshot"), ...readdirSync(join(source, "snapshot"))]);
    writeFileSync(join(banks, "ai-memory.tar.gz"), execFileSync("gzip", ["-nc", join(source, "snapshot.tar")]));
    write(join(source, "raw/raw/sessao.jsonl"), "{}\n");
    if (kind === "rawOutside") write(join(source, "raw/fora.txt"), "fora\n");
    if (kind === "rawLink") symlinkSync("/etc/passwd", join(source, "raw/raw/atalho"));
    execFileSync("tar", [...fixed, "-cf", join(banks, "ai-memory-raw.tar"), "-C", join(source, "raw"), ...(kind === "rawOutside" ? ["raw", "fora.txt"] : ["raw"])]);
  };

  /** Uma pasta de bancos como a de um pacote aberto. `deployed`: o app ja existe. `cut`: a transferencia chega pela metade. */
  const restore = ({ banks = Object.keys(BANKS), deployed = false, cut = false, keep = false, folder = null, memory = null, sqlite = false, networkpolicy = "" } = {}) => {
    for (const path of ["calls.log", "manifests.yaml", "deployed", "state", "pods", "banks", "tmp", ...(keep ? [] : ["vol"])]) {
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
      writeMemoryArchive(join(root, "banks"), memory);
    }
    if (deployed) write(join(root, "deployed"), "");
    if (cut) write(join(root, "state/cut-input"), cut === "folder" ? "folder" : "tudo");
    if (networkpolicy) write(join(root, "state/networkpolicy"), networkpolicy);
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
    for (const script of ["restore-data.sh", "backup-lib.sh"]) write(join(root, script), readFileSync(join(HERE, script), "utf8").replaceAll("/opt/braid", box));
    for (const stub of ["kubectl", "ai-memory"]) {
      mkdirSync(join(root, "bin"), { recursive: true });
      copyFileSync(join(HERE, "testing", stub), join(root, "bin", stub));
      chmodSync(join(root, "bin", stub), 0o755);
    }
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

  const memoryRows = () => {
    const db = new DatabaseSync(volume("ai-memory-data", "db/memory.sqlite"), { readOnly: true });
    try {
      return db.prepare("SELECT count(*) AS n FROM pages").get().n;
    } finally {
      db.close();
    }
  };

  test("o ai-memory volta para ai-memory-data pelo restore do proprio programa, sem o que o git do wiki executaria; repetir nao muda", () => {
    const result = restore({ memory: "ok" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(memoryRows(), 2);
    assert.equal(read(volume("ai-memory-data", "wiki/pagina.md")), "# memoria de teste\n");
    assert.equal(read(volume("ai-memory-data", "raw/sessao.jsonl")), "{}\n");
    assert.equal(existsSync(volume("ai-memory-data", "wiki/.git/config")), false, "o config do git do wiki do pacote nao entra");
    assert.equal(existsSync(volume("ai-memory-data", "config.toml")), false, "o config.toml do pacote nao e adotado");
    assert.match(read(volume("ai-memory-data", ".braid-restore-sha256")), /^[0-9a-f]{64}\n$/);
    assert.match(result.stdout, /O volume ai-memory-data foi restaurado/);
    assert.deepEqual(result.pods, []);
    assert.equal(existsSync(volume("ai-memory-data", "ai-memory.tar.gz")), false, "o retrato fica no /tmp do pod, que sai com ele, e nao no volume");

    const again = restore({ memory: "ok", keep: true });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /ja esta com este pacote do ai-memory/);
  });

  test("o auxiliar do ai-memory usa a imagem fixada no manifesto, nasce depois do namespace, do volume e da politica sem rede", () => {
    const result = restore({ memory: "ok" });
    assert.equal(result.status, 0, result.stderr);
    const documents = result.manifests.split(/^---$/m).filter((doc) => doc.trim());
    const at = (pattern) => documents.findIndex((doc) => pattern.test(doc));
    const [namespace, claim, policy, pod] = [at(/kind: Namespace[\s\S]*name: ai-memory\b/), at(/kind: PersistentVolumeClaim[\s\S]*name: ai-memory-data/), at(/kind: NetworkPolicy[\s\S]*namespace: ai-memory/), at(/kind: Pod[\s\S]*namespace: ai-memory/)];
    assert.ok(namespace >= 0 && claim >= 0 && namespace < pod && claim < pod, `namespace e volume antes do pod: ${[namespace, claim, pod]}`);
    assert.ok(policy >= 0 && policy < pod, `a politica vem antes do pod: ${[policy, pod]}`);
    assert.doesNotMatch(documents[policy], /^\s*(ingress|egress):/m);
    assert.match(documents[policy], /values: \[braid-backup, braid-restore\]/);
    const manifest = readFileSync(join(HERE, "ai-memory.yaml"), "utf8").match(/image: (docker\.io\/akitaonrails\/ai-memory:\S+@sha256:[0-9a-f]{64})/)[1];
    assert.match(documents[pod], new RegExp(`image: "${manifest.replaceAll(".", "\\.")}"`));
    assert.match(documents[pod], /imagePullPolicy: IfNotPresent/);
    assert.match(documents[pod], /labels: \{app: braid-restore\}/);
    assert.match(documents[pod], /runAsNonRoot: true, runAsUser: 1000/);
  });

  test("a politica sem rede nao se aplica: o auxiliar do ai-memory nao nasce e nada e gravado", () => {
    const result = restore({ memory: "ok", networkpolicy: "auxiliares-sem-rede" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Nao consegui isolar os pods auxiliares do namespace ai-memory/);
    assert.equal(existsSync(volume("ai-memory-data", "db/memory.sqlite")), false);
    assert.doesNotMatch(result.manifests.split(/^---$/m).filter((doc) => /namespace: ai-memory/.test(doc)).join("\n"), /kind: Pod/);
  });

  test("um volume do ai-memory com outros dados nao e substituido; um retrato cortado no caminho para sem gravar", () => {
    assert.equal(restore({ memory: "ok" }).status, 0);
    rmSync(join(volume("ai-memory-data"), ".braid-restore-sha256"));
    write(volume("ai-memory-data", "outro.txt"), "outro\n");
    const refused = restore({ memory: "ok", keep: true });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ai-memory-data ja tem dados diferentes/);
    assert.equal(read(volume("ai-memory-data", "outro.txt")), "outro\n");

    const cut = restore({ memory: "ok", cut: "tudo" });
    assert.equal(cut.status, 1);
    assert.match(cut.stderr, /chegou diferente ao volume/);
    assert.equal(existsSync(volume("ai-memory-data", "db/memory.sqlite")), false);
  });

  test("um retrato com entrada fora do ai-memory, ou um raw com caminho fora de raw/ ou com atalho, e recusado sem gravar", () => {
    for (const [kind, message] of [["bad", /ai-memory.tar.gz do pacote nao serve/], ["rawOutside", /ai-memory-raw.tar tem entradas fora de raw/], ["rawLink", /ai-memory-raw.tar tem atalhos/]]) {
      const result = restore({ memory: kind });
      assert.equal(result.status, 1, kind);
      assert.match(result.stderr, message, kind);
      assert.equal(existsSync(volume("ai-memory-data", "db/memory.sqlite")), false, kind);
      assert.doesNotMatch(result.manifests, /kind: Namespace/, `${kind}: nada e criado antes de conferir o pacote`);
    }
  });

  test("pacote de antes de o ai-memory entrar no backup: avisa e restaura o resto", () => {
    const result = restore();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /sem ai-memory\.tar\.gz/);
    assert.doesNotMatch(result.manifests, /namespace: ai-memory/);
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
