// Roda o restore-data.sh de verdade com um kubectl de mentira: cada volume e uma pasta, e o `exec` num pod auxiliar roda o
// mesmo comando na pasta do volume que o pod montou. Cobre o que um cluster novo precisa: os volumes antes do app, os
// bancos identicos ao do pacote, e a recusa de tocar num cluster ou num volume que ja tem dados.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  /** Uma pasta de bancos como a de um pacote aberto. `deployed`: o app ja existe. `cut`: a transferencia chega pela metade. */
  const restore = ({ banks = Object.keys(BANKS), deployed = false, cut = false, keep = false } = {}) => {
    for (const path of ["calls.log", "manifests.yaml", "deployed", "cut", "pods", "banks", ...(keep ? [] : ["volumes"])]) {
      rmSync(join(root, path), { recursive: true, force: true });
    }
    for (const claim of new Set(Object.values(BANKS))) mkdirSync(volume(claim), { recursive: true });
    mkdirSync(join(root, "pods"));
    mkdirSync(join(root, "banks"));
    for (const file of banks) write(join(root, "banks", file), `conteudo de ${file}\n`);
    if (deployed) write(join(root, "deployed"), "");
    if (cut) write(join(root, "cut"), "");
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

  before(() => {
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
  if [[ -e "$STUB_ROOT/cut" && "$script" == *"cat >"* ]]; then head -c 4 | bash -c "$script"; else bash -c "$script"; fi
  exit
fi
exit 0
`,
      0o755,
    );
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("cluster novo: cria so os volumes, poe os tres bancos identicos, sem -wal nem -shm velho, e apaga os pods", () => {
    for (const claim of ["api-data", "auth-data"]) mkdirSync(volume(claim), { recursive: true });
    write(volume("api-data", "api.sqlite-wal"), "velho");
    write(volume("auth-data", "auth.sqlite-shm"), "velho");
    const result = restore({ keep: true });
    assert.equal(result.status, 0, result.stderr);
    for (const [file, claim] of Object.entries(BANKS)) assert.equal(read(volume(claim, file)), `conteudo de ${file}\n`);
    assert.deepEqual(readdirSync(volume("api-data")).sort(), ["agents.sqlite", "api.sqlite"]);
    assert.deepEqual(readdirSync(volume("auth-data")), ["auth.sqlite"]);
    assert.deepEqual(result.pods, []);
    // Do manifesto de producao saem os dois volumes e nenhum objeto que suba o app.
    assert.deepEqual([...result.manifests.matchAll(/^kind: (\w+)$/gm)].map((match) => match[1]), ["PersistentVolumeClaim", "PersistentVolumeClaim", "Pod", "Pod"]);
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
});
