// Uma bancada de mentira para o `secrets:push` e o `vault:setup`: pasta propria, `HOME` e `TMPDIR` vazios e os dubles no PATH.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUSH = join(HERE, "..", "push.mjs");
const VAULT_SETUP = join(HERE, "..", "vault-setup.mjs");
const ENV_SETUP = join(HERE, "..", "env-setup.mjs");
const ROOT = join(HERE, "..", "..", "..");
const STUBS = join(HERE, "stubs.mjs");
// Onde um valor pode existir: o cofre e o cluster de mentira.
const HOLDERS = ["vault.json", "cluster.json"];

export function createLab(environments) {
  const dir = mkdtempSync(join(tmpdir(), "secrets-push-"));
  const bin = join(dir, "bin");
  for (const folder of [bin, join(dir, "home"), join(dir, "tmp")]) mkdirSync(folder);
  const script = (name, content) => {
    writeFileSync(join(bin, name), content);
    chmodSync(join(bin, name), 0o755);
  };
  for (const name of ["op", "kubectl", "k3s"]) script(name, `#!/bin/sh\nexec "${process.execPath}" "${STUBS}" ${name} "$@"\n`);
  script("sudo", "#!/bin/sh\necho 'sudo: a password is required' >&2\nexit 1\n");
  // O ultimo argumento e o comando remoto; o stdin segue para ele, como no ssh.
  script("ssh", `#!/bin/sh\necho "$*" >> "$LAB_DIR/ssh.log"\nfor last; do :; done\nexec sh -c "$last"\n`);

  const json = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  const save = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value));
  save("vault.json", { version: "2.44.0", environments });
  save("cluster.json", {
    encryption: "Encryption Status: Enabled\nCurrent Rotation Stage: start",
    objects: {},
    stuck: [],
    failWrite: null,
  });
  const edit = (file, change) => {
    const value = json(file);
    change(value);
    save(file, value);
  };
  const lines = (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean) : []);
  let output = "";

  const push = (service, env = {}) => {
    for (const log of ["calls.log", "ssh.log"]) rmSync(join(dir, log), { force: true });
    const run = spawnSync(process.execPath, [PUSH, ...(service ? [service] : [])], {
      encoding: "utf8",
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: join(dir, "home"),
        TMPDIR: join(dir, "tmp"),
        LAB_DIR: dir,
        BRAID_VPS_ADMIN_HOST: "servidor-de-teste",
        BRAID_SECRETS_WAIT_SECONDS: "1",
        ...env,
      },
    });
    const all = run.stdout + run.stderr;
    output += all;
    const calls = lines("calls.log").map((line) => JSON.parse(line));
    const kubectl = calls.filter((call) => call.program === "kubectl").map((call) => call.args.join(" "));
    const restarted = kubectl.flatMap((line) => line.match(/rollout restart deployment\/(\S+)/)?.[1] ?? []);
    const op = calls.filter((call) => call.program === "op");
    const reads = op.filter((call) => call.args[0] === "environment").map((call) => call.args[3]);
    // Os argumentos de tudo o que rodou tambem entram na procura de vazamentos.
    output += JSON.stringify(calls) + lines("ssh.log").join("\n");
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, all, ssh: lines("ssh.log"), kubectl, restarted, op, reads };
  };

  const files = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)]));

  const vaultSetup = (...targets) => {
    rmSync(join(dir, "calls.log"), { force: true });
    const run = spawnSync(process.execPath, ["--import", "tsx", VAULT_SETUP, ...targets], {
      cwd: ROOT,
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: join(dir, "home"), TMPDIR: join(dir, "tmp"), LAB_DIR: dir },
    });
    const op = lines("calls.log").map((line) => JSON.parse(line));
    output += run.stdout + run.stderr + JSON.stringify(op);
    const writes = op.filter((call) => ["create", "edit"].includes(call.args[2])).map((call) => `${call.args[2]} ${call.args[3]} ${call.args[6]}`);
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, all: run.stdout + run.stderr, writes };
  };

  const envSetup = (args = [], env = {}) => {
    rmSync(join(dir, "calls.log"), { force: true });
    const run = spawnSync(process.execPath, [ENV_SETUP, ...args], {
      encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: join(dir, "home"), TMPDIR: join(dir, "tmp"), LAB_DIR: dir, ...env },
    });
    const op = lines("calls.log").map((line) => JSON.parse(line));
    return { status: run.status, stdout: run.stdout, stderr: run.stderr, all: run.stdout + run.stderr, op, home: join(dir, "home") };
  };

  return {
    push,
    vaultSetup,
    envSetup,
    setItems: (items) => edit("vault.json", (vault) => (vault.items = items)),
    environment: (name) => json("vault.json").environments[name],
    failWrite: (name) => edit("vault.json", (vault) => (vault.failWrite = name)),
    setEnvironment: (name, variables) => edit("vault.json", (vault) => (vault.environments[name] = variables)),
    setRawEnvironment: (name, raw) => edit("vault.json", (vault) => (vault.environments[name] = raw)),
    setOpVersion: (version) => edit("vault.json", (vault) => (vault.version = version)),
    editCluster: (change) => edit("cluster.json", change),
    object: (kind, name) => json("cluster.json").objects[`${kind}/${name}`],
    data: (kind, name) => {
      const { data = {} } = json("cluster.json").objects[`${kind}/${name}`] ?? {};
      return kind === "secret" ? Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value, "base64").toString("utf8")])) : data;
    },
    /** Onde o sentinela apareceu fora do cofre e do cluster: nos argumentos, na saida ou num arquivo, cru ou em base64. */
    leaks(sentinel) {
      const needles = [sentinel, ...[0, 1, 2].map((offset) => Buffer.from("x".repeat(offset) + sentinel).toString("base64").slice(4, -4))];
      const places = [["saida e argumentos", output], ...files(dir).filter((file) => !HOLDERS.includes(relative(dir, file))).map((file) => [relative(dir, file), readFileSync(file, "utf8")])];
      return places.filter(([, text]) => needles.some((needle) => text.includes(needle))).map(([place]) => place);
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}
