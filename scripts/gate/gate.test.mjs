import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import openCodePlugin, { skipsBattery } from "../../.opencode/plugins/bateria/index.js";
import { withE2eTrace } from "../pipeline/e2e-trace.mjs";
import { batteryGroups, canTestDesktop, touchesDesktop } from "./battery.mjs";
import { runBattery } from "./gate.mjs";
import { installHook } from "./install-hook.mjs";
import { commitTree, pruneReceipts, receiptFor, receiptsRoot, workingTree } from "./receipts.mjs";
import { scriptTests } from "./script-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const VITEST_CONFIGS = readdirSync(REPO).filter((name) => /^vitest\..*config\.mts$/.test(name));
let base;
let repo;

const git = (dir, ...args) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const write = (file, content) => {
  mkdirSync(dirname(join(repo, file)), { recursive: true });
  writeFileSync(join(repo, file), content);
};
const commit = (message) => {
  git(repo, "add", "--all");
  git(repo, "commit", "--quiet", "--message", message);
  return git(repo, "rev-parse", "HEAD");
};
const passed = (tree) => {
  const receipt = receiptFor(repo, tree);
  receipt.prepare();
  receipt.pass({ finishedAt: "agora" });
};

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "braid-gate-test-"));
  repo = join(base, "repo");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  write(".gitignore", "ignorado\n");
  write("a.txt", "um\n");
  write("scripts/gate/gate.mjs", "\n");
  commit("inicio");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test("a arvore da pasta e a do commit que sair dela, sem mexer no indice do usuario", () => {
  assert.equal(workingTree(repo), commitTree(repo, "HEAD"));
  write("a.txt", "dois\n");
  write("novo.txt", "novo\n");
  write("ignorado", "fora\n");
  const tree = workingTree(repo);
  assert.notEqual(tree, commitTree(repo, "HEAD"));
  assert.equal(git(repo, "diff", "--cached", "--name-only"), "");
  commit("mudanca");
  assert.equal(commitTree(repo, "HEAD"), tree);
});

test("a arvore conta a pasta inteira mesmo chamada de uma subpasta", () => {
  write("sub/b.txt", "b\n");
  write("a.txt", "dois\n");
  assert.equal(workingTree(join(repo, "sub")), workingTree(repo));
});

test("o comprovante vale para todas as worktrees do clone", () => {
  const linked = join(base, "outra");
  git(repo, "worktree", "add", "--quiet", linked, "-b", "outra");
  passed(workingTree(repo));
  assert.ok(receiptFor(linked, workingTree(linked)).complete());
});

test("comprovante velho e apagado, recente fica", () => {
  passed("velho");
  passed("recente");
  const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(join(receiptsRoot(repo), "velho"), old, old);
  pruneReceipts(repo);
  assert.deepEqual(readdirSync(receiptsRoot(repo)), ["recente"]);
});

const steps = (...names) => names.map((name) => ({ name }));

async function battery(groups, { fail, trees = [] } = {}) {
  const ran = [];
  const receipt = receiptFor(repo, "arvore");
  receipt.prepare();
  const run = async (group) =>
    group.map(({ name }) => {
      ran.push(name);
      return { name, ok: name !== fail, aborted: false, ms: 1 };
    });
  const problem = await runBattery({ groups, receipt, tree: "arvore", currentTree: () => trees.shift() ?? "arvore", context: {}, run });
  return { problem, ran };
}

test("a etapa que falha para a bateria, e a retomada pula so o que passou, menos o build", async () => {
  const groups = [steps("biome", "typecheck"), steps("unit", "build"), steps("e2e")];
  const first = await battery(groups, { fail: "unit" });
  assert.equal(first.problem.reason, "failed");
  assert.equal(first.problem.step.name, "unit");
  assert.deepEqual(first.ran, ["biome", "typecheck", "unit", "build"]);
  const second = await battery(groups);
  assert.equal(second.problem, null);
  assert.deepEqual(second.ran, ["unit", "build", "e2e"]);
});

test("arquivo que muda durante a bateria a invalida", async () => {
  const { problem, ran } = await battery([steps("biome"), steps("unit"), steps("e2e")], { trees: ["arvore", "outra"] });
  assert.equal(problem.reason, "changed");
  assert.deepEqual(ran, ["biome", "unit"]);
});

test("uma bateria por worktree, e encerrar a entrada encerra a bateria e solta a trava", async () => {
  // Uma bateria de mentira no lugar do gate.mjs: deixa um processo para tras e espera.
  write("scripts/gate/run.sh", readFileSync(join(HERE, "run.sh"), "utf8"));
  write(
    "scripts/gate/gate.mjs",
    `import { spawn } from "node:child_process";
     if (process.argv[2] === "curta") process.exit(0);
     const orphan = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
     console.log(process.pid, orphan.pid);
     setInterval(() => {}, 1000);`,
  );
  const run = (...args) => spawnSync("bash", ["scripts/gate/run.sh", ...args], { cwd: repo, encoding: "utf8" });
  const first = spawn("bash", ["scripts/gate/run.sh"], { cwd: repo, stdio: ["ignore", "pipe", "inherit"] });
  const [pid, orphan] = String(await new Promise((done) => first.stdout.once("data", done))).split(" ").map(Number);
  try {
    assert.equal(pid, first.pid, "o processo que se encerra e o da propria bateria");
    assert.match(run("curta").stderr, /Ja ha uma bateria/);
    const closed = new Promise((done) => first.once("close", done));
    first.kill("SIGTERM");
    await closed;
    assert.equal(run("curta").status, 0);
  } finally {
    process.kill(orphan);
  }
});

/** Um remoto vazio com o hook instalado; `push` empurra da pasta do clone, ou de outra worktree dele. */
function pushable() {
  const origin = join(base, "origin.git");
  git(base, "init", "--quiet", "--bare", origin);
  git(repo, "remote", "add", "origin", origin);
  installHook(repo);
  const push = (args, dir = repo) => spawnSync("git", ["-C", dir, "push", "origin", ...args], { encoding: "utf8" });
  return { origin, push };
}

test("o push de um conteudo sem comprovante e recusado, e com comprovante passa", () => {
  const { origin, push } = pushable();
  const refused = push(["main"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /main \([0-9a-f]{12}\) nao passou na bateria/);
  assert.doesNotMatch(refused.stderr, /anterior a bateria/);
  assert.equal(git(origin, "for-each-ref"), "");

  passed(workingTree(repo));
  assert.equal(push(["main:x"]).status, 0);
  // A mesma arvore com outra mensagem continua valendo; um byte a mais, nao.
  git(repo, "commit", "--quiet", "--amend", "--message", "outra mensagem");
  assert.equal(push(["main:y"]).status, 0);
  write("a.txt", "tres\n");
  commit("mais um");
  assert.notEqual(push(["main:z"]).status, 0);
  // Uma branch sem comprovante segura o push inteiro, mesmo junto de outra que passou.
  assert.notEqual(push(["main~1:w", "main:z"]).status, 0);
  git(repo, "tag", "v1");
  assert.equal(push(["v1"]).status, 0, "tag nao entrega codigo");
  assert.equal(push(["--delete", "x"]).status, 0);
  assert.equal(git(origin, "for-each-ref", "--format=%(refname)"), "refs/heads/y\nrefs/tags/v1");
});

test("a branch anterior a bateria tambem e recusada, de qualquer worktree, e o aviso diz o que trazer", () => {
  const { push } = pushable();
  const old = join(base, "antiga");
  git(repo, "worktree", "add", "--quiet", old, "-b", "antiga");
  git(old, "rm", "--quiet", "-r", "scripts/gate");
  git(old, "commit", "--quiet", "--message", "sem a bateria");
  const refused = push(["antiga"], old);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /anterior a bateria: traga a main/);
  assert.notEqual(push(["antiga"]).status, 0);
});

test("o hook e instalado uma vez, troca o antigo e nao toma o lugar de um mais novo ou de outra origem", () => {
  const { path } = installHook(repo);
  const content = readFileSync(path, "utf8");
  const after = (hook) => {
    writeFileSync(path, hook);
    const { problem } = installHook(repo);
    return { problem, hook: readFileSync(path, "utf8") };
  };
  assert.deepEqual(after(content), { problem: undefined, hook: content });
  assert.equal(after("#!/bin/sh\n# braid-gate: o primeiro\n").hook, content);
  const newer = "#!/bin/sh\n# bateria-braid 99\n";
  assert.deepEqual(after(newer), { problem: undefined, hook: newer });
  const foreign = after("#!/bin/sh\necho meu\n");
  assert.match(foreign.problem, /ja existe/);
  assert.equal(foreign.hook, "#!/bin/sh\necho meu\n");
});

test("no OpenCode, o comando que pularia a bateria e barrado antes de rodar", async () => {
  const skips = ["git push --no-verify", "git push origin x --no-veri", "cd x && git -C y push \\\n  --no-verify", "git -c core.hooksPath=/dev/null push", 'git config core.hooksPath "/tmp/x"'];
  const allowed = ["git push -u origin x", "git commit --no-verify -m x", "git config --get core.hooksPath 2>/dev/null", "git push; echo --no-verify", "pnpm gate"];
  assert.deepEqual(skips.filter((command) => !skipsBattery(command)), []);
  assert.deepEqual(allowed.filter(skipsBattery), []);

  const hooks = {};
  await openCodePlugin.setup({ tool: { hook: async (name, callback) => Object.assign(hooks, { [name]: callback }) } });
  assert.throws(() => hooks["execute.before"]({ tool: "shell", input: { command: skips[0] } }), /BLOQUEADO/);
  assert.equal(hooks["execute.before"]({ tool: "shell", input: { command: allowed[0] } }), undefined);
  assert.equal(hooks["execute.before"]({ tool: "read", input: { path: "x" } }), undefined);
});

test("o desktop roda com o Qt da maquina ou num container, e a falta dos dois so importa se a branch mexe nele", () => {
  const bin = join(base, "bin");
  mkdirSync(bin);
  // So o que o desktop.sh usa para decidir, para o resultado nao depender do que esta maquina tem instalado.
  symlinkSync("/usr/bin/dirname", join(bin, "dirname"));
  const tool = (name, content = "exit 0") => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${content}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  const how = () => spawnSync("/bin/bash", [join(HERE, "desktop.sh"), "--how"], { env: { PATH: bin }, encoding: "utf8" }).stdout.trim();
  tool("cmake");
  assert.equal(how(), "nada", "CMake sem Qt nao compila");
  assert.equal(canTestDesktop({ PATH: bin }), false);
  tool("docker", "exit 1");
  assert.equal(how(), "nada", "Docker instalado e parado nao serve");
  tool("docker");
  assert.equal(how(), "container");
  assert.equal(canTestDesktop({ PATH: bin }), true);
  tool("qmake6");
  assert.equal(how(), "maquina");

  assert.equal(touchesDesktop(repo), true, "sem origin/main, supoe que mexe");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  assert.equal(touchesDesktop(repo), false);
  write("apps/desktop/src/x.cpp", "\n");
  assert.equal(touchesDesktop(repo), true);
  commit("desktop");
  assert.equal(touchesDesktop(repo), true);
});

test("o teto dos agentes e escrito nas unidades do systemd do usuario e sai inteiro", () => {
  const bin = join(base, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "$@" >> ${base}/systemctl.log\n`);
  chmodSync(join(bin, "systemctl"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, XDG_CONFIG_HOME: join(base, "config"), BRAID_AGENTS_MEMORY: "24G", BRAID_DEV_SLICE_MEMORY: "9G" };
  const limit = (command) => spawnSync("bash", [join(HERE, "agents-limit.sh"), command], { env, encoding: "utf8" });
  const units = join(base, "config/systemd/user");

  assert.equal(limit("status").status, 1);
  assert.equal(limit("install").status, 0);
  assert.match(readFileSync(join(units, "t3code-.scope.d/braid-limite.conf"), "utf8"), /^OOMPolicy=continue$/m);
  assert.match(readFileSync(join(units, "app-t3code.slice.d/braid-limite.conf"), "utf8"), /^MemoryMax=24G$/m);
  assert.match(readFileSync(join(units, "braid-dev.slice.d/braid-limite.conf"), "utf8"), /^MemoryMax=9G$/m);
  assert.equal(limit("uninstall").status, 0);
  assert.deepEqual(readdirSync(units), []);
  assert.equal(readFileSync(join(base, "systemctl.log"), "utf8"), "--user daemon-reload\n--user daemon-reload\n");
});

// A regra do dono do repo: nenhum trabalho sai sem todos os testes, o typecheck e o biome.
test("a bateria tem biome, typecheck e todos os tipos de teste do repositorio, e o build roda sozinho", () => {
  const all = batteryGroups({ workers: 4, desktop: true }).flat();
  const names = all.map((step) => step.name).sort();
  assert.deepEqual(names, ["agentes", "biome", "build", "desktop", "e2e", "e2e-dev", "fixtures", "integration", "mobile", "scripts", "typecheck", "unit"]);

  // O e2e e o typecheck leem ou gravam os `dist/` que o build grava.
  const groups = batteryGroups({ workers: 4, desktop: true }).map((group) => group.map((step) => step.name));
  assert.deepEqual(groups.find((group) => group.includes("build")), ["build"]);
  const position = (name) => groups.findIndex((group) => group.includes(name));
  assert.ok(position("build") < position("fixtures") && position("fixtures") < position("e2e"));
  // Quem compila dentro de uma suite apagaria os `dist/` que a outra esta lendo: na bateria todas recebem o aviso.
  for (const name of ["e2e", "e2e-dev", "integration"]) {
    const step = withE2eTrace(all.find((each) => each.name === name), "logs");
    assert.equal(step.env.BRAID_DIST_READY, "1", name);
  }
  // O Playwright esvazia a pasta do rastro ao comecar: as duas rodadas nao podem dividir a mesma.
  const traces = all.map((step) => withE2eTrace(step, "logs").env?.BRAID_E2E_OUTPUT_DIR).filter(Boolean);
  assert.deepEqual(traces.sort(), ["logs/e2e-dev-results", "logs/e2e-results"]);
  const builders = execFileSync("git", ["-C", REPO, "grep", "-lE", 'turbo", "run", "build"', "--", "apps", "packages", "test"], { encoding: "utf8" }).trim().split("\n");
  for (const file of builders) assert.match(readFileSync(join(REPO, file), "utf8"), /process\.env\.BRAID_DIST_READY/, file);

  const { scripts } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  const commands = all.flatMap((step) => step.args).map((arg) => scripts[arg] ?? "").join("\n");
  // A vaga do e2e e pedida na bateria e no script: os dois precisam pedir o mesmo.
  const e2eNeeds = all.find((step) => step.name === "e2e").args.slice(1, 5).join(" ");
  assert.ok(scripts["test:e2e"].includes(`slot.sh ${e2eNeeds} playwright`), e2eNeeds);
  // Os testes de avaliacao chamam modelos pagos: so rodam a pedido.
  const onRequest = new Set(["vitest.eval.config.mts"]);
  for (const file of VITEST_CONFIGS.filter((name) => !onRequest.has(name))) {
    // O `vitest run` sem `--config` e o da `vitest.config.mts`.
    const run = file === "vitest.config.mts" ? /vitest run (?!.*--config )/ : new RegExp(`vitest run .*--config ${file} `);
    assert.ok(commands.split("\n").some((command) => run.test(command)), `nenhuma etapa da bateria roda ${file}`);
  }
});

test("nenhum arquivo de teste do git fica fora das suites", () => {
  const lines = (command, ...args) => execFileSync(command, args, { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  // `[projeto] caminho`, relativo a raiz.
  const listed = ["vitest.config.mts", "vitest.integration.config.mts"].flatMap((config) =>
    lines("pnpm", "exec", "vitest", "list", "--filesOnly", "--config", config).map((line) => line.replace(/^\[[^\]]*\] /, "")),
  );
  const covered = new Set([...listed, ...scriptTests(REPO).node, ...scriptTests(REPO).shell]);
  // O Playwright pega todo `*.e2e.spec.ts` da pasta dele.
  const e2e = /^test\/e2e\/.*\.e2e\.spec\.ts$/;
  const orphans = lines("git", "ls-files")
    .filter((file) => /\.(test|spec)\.([cm]?[jt]sx?|sh)$/.test(file))
    .filter((file) => !covered.has(file) && !e2e.test(file));
  assert.deepEqual(orphans, [], "ponha a pasta numa config do vitest ou na bateria (scripts/gate/battery.mjs)");
});

test("os testes de script sao achados no git, inclusive o que ainda nao foi commitado, menos os do vitest", () => {
  write("scripts/x/novo.test.mjs", "\n");
  write("scripts/x/novo.test.sh", "\n");
  write("scripts/x/do-vitest.test.mjs", 'import { expect, it } from "vitest";\n');
  write("scripts/x/apagado.test.mjs", "\n");
  git(repo, "add", "scripts/x/apagado.test.mjs");
  rmSync(join(repo, "scripts/x/apagado.test.mjs"));
  assert.deepEqual(scriptTests(repo), { node: ["scripts/x/novo.test.mjs"], shell: ["scripts/x/novo.test.sh"] });
  assert.ok(existsSync(join(REPO, scriptTests(REPO).node[0])));
});
