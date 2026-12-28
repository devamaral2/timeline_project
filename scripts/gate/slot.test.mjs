import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SLOT = join(dirname(fileURLToPath(import.meta.url)), "slot.sh");
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "braid-slot-"));
  available(30_000);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A memoria livre que a fila enxerga, em MB. */
function available(mb) {
  writeFileSync(join(dir, "meminfo"), `MemTotal: 40000000 kB\nMemAvailable: ${mb * 1024} kB\n`);
}

// O teste roda dentro da bateria, que segura uma vaga: sem tirar a marca, nenhuma fila seria exercitada.
function env(extra = {}) {
  const { BRAID_SLOT_HELD: _held, GITHUB_ACTIONS: _actions, ...clean } = process.env;
  return {
    ...clean,
    BRAID_SLOT_DIR: join(dir, "slots"),
    BRAID_HEAVY_SLOTS: "1",
    BRAID_MEMINFO: join(dir, "meminfo"),
    BRAID_CGROUP: join(dir, "cgroup"),
    BRAID_SLOT_MIN_FREE_MB: "2000",
    ...extra,
  };
}

function start(args, extra) {
  const child = spawn("bash", [SLOT, ...args], { env: env(extra), stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const done = new Promise((resolve) => child.on("close", (code) => resolve({ code, stderr })));
  return { child, done, stderr: () => stderr };
}

async function until(condition, what) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await sleep(50);
  }
  assert.fail(`nao aconteceu: ${what}`);
}

const log = () => (existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8").trim().split("\n") : []);
const task = (name, seconds) => ["sh", "-c", `echo +${name} >> ${dir}/log; sleep ${seconds}; echo -${name} >> ${dir}/log`];

test("com uma vaga, duas tarefas pesadas nunca rodam juntas", async () => {
  const first = start(task("a", 0.5));
  await until(() => log().includes("+a"), "a primeira comecar");
  const second = start(task("b", 0.1));
  await Promise.all([first.done, second.done]);
  assert.deepEqual(log(), ["+a", "-a", "+b", "-b"]);
  assert.match(second.stderr(), /\[fila\]/);
});

test("com duas vagas, as duas rodam ao mesmo tempo", async () => {
  const both = ["a", "b"].map((name) => start(task(name, 0.6), { BRAID_HEAVY_SLOTS: "2" }));
  await Promise.all(both.map((each) => each.done));
  assert.deepEqual(log().slice(0, 2).sort(), ["+a", "+b"]);
});

test("a tarefa rapida nao espera a pesada", async () => {
  const heavy = start(task("pesada", 3));
  await until(() => log().includes("+pesada"), "a pesada comecar");
  await start(["--quick", ...task("rapida", 0)]).done;
  assert.deepEqual(log(), ["+pesada", "+rapida", "-rapida"]);
  heavy.child.kill("SIGTERM");
  await heavy.done;
});

test("devolve o codigo de saida e os argumentos do comando como vieram", () => {
  const result = spawnSync("bash", [SLOT, "sh", "-c", 'printf "%s|" "$@"; exit 7', "sh", "a b", "--filter=!@repo/x"], {
    env: env(),
    encoding: "utf8",
  });
  assert.equal(result.status, 7);
  assert.equal(result.stdout, "a b|--filter=!@repo/x|");
});

test("dentro de uma vaga, outra chamada nao pede vaga", () => {
  const result = spawnSync("bash", [SLOT, "bash", SLOT, "echo", "dentro"], { env: env(), encoding: "utf8", timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "dentro");
});

test("SIGTERM encerra o comando e libera a vaga", async () => {
  const running = start(["sh", "-c", `echo +a >> ${dir}/log; exec sleep 30`]);
  await until(() => log().includes("+a"), "a tarefa comecar");
  running.child.kill("SIGTERM");
  assert.notEqual((await running.done).code, 0);
  assert.equal((await start(["true"]).done).code, 0);
});

test("processo que o comando deixa para tras nao segura a vaga", async () => {
  const leaving = spawnSync("bash", [SLOT, "sh", "-c", "sleep 20 >/dev/null 2>&1 & echo $!"], { env: env(), encoding: "utf8" });
  const orphan = Number(leaving.stdout.trim());
  try {
    const next = spawnSync("bash", [SLOT, "true"], { env: env(), timeout: 5_000 });
    assert.equal(next.status, 0);
  } finally {
    process.kill(orphan);
  }
});

test("a tarefa que ocupa duas vagas so entra quando as duas estao livres, e nunca pede mais do que existe", async () => {
  const slots = { BRAID_HEAVY_SLOTS: "2" };
  const first = start(task("a", 0.5), slots);
  await until(() => log().includes("+a"), "a primeira comecar");
  const wide = start(["--slots", "2", ...task("larga", 0.3)], slots);
  await until(() => wide.stderr().includes("faltam vagas"), "o aviso das vagas");
  const last = start(task("b", 0), slots);
  await Promise.all([first.done, wide.done, last.done]);
  assert.deepEqual(log(), ["+a", "-a", "+larga", "-larga", "+b", "-b"]);
  assert.equal((await start(["--slots", "5", "true"]).done).code, 0);
});

test("tarefa pesada espera caber na memoria livre, e a rapida nao", async () => {
  available(5_000);
  const heavy = start(["--memory", "4000", ...task("pesada", 0)]);
  await until(() => heavy.stderr().includes("pouca memoria"), "o aviso de memoria");
  assert.equal((await start(["--quick", "true"]).done).code, 0);
  assert.deepEqual(log(), []);
  available(6_100);
  assert.equal((await heavy.done).code, 0);
  assert.deepEqual(log(), ["+pesada", "-pesada"]);
});

test("a memoria prometida a uma tarefa que ainda nao a usou nao serve para outra, e volta quando ela termina", async () => {
  const slots = { BRAID_HEAVY_SLOTS: "3" };
  available(12_000);
  for (const kind of [[], ["--quick"]]) {
    rmSync(join(dir, "log"), { force: true });
    const first = start([...kind, "--memory", "7000", ...task("a", 1.5)], slots);
    await until(() => log().includes("+a"), "a primeira comecar");
    const second = start(["--memory", "4000", ...task("b", 0)], slots);
    await Promise.all([first.done, second.done]);
    assert.deepEqual(log(), ["+a", "-a", "+b", "-b"], kind.join());
  }
});

test("a parte da reserva que a tarefa ja usa nao e descontada duas vezes", async () => {
  const slots = { BRAID_HEAVY_SLOTS: "2" };
  // Sem descontar o que ja esta em uso, faltariam 200 MB para a segunda.
  available(6_100);
  const memory = "const held = Buffer.alloc(300 * 1024 * 1024, 1); require('fs').writeFileSync(process.argv[1], '+a\\n'); setTimeout(() => held, 20000)";
  const first = start(["--memory", "300", process.execPath, "-e", memory, join(dir, "log")], slots);
  await until(() => log().includes("+a"), "a primeira comecar");
  const second = start(["--memory", "4000", "true"], slots);
  assert.equal((await second.done).code, 0);
  assert.equal(second.stderr(), "");
  first.child.kill("SIGTERM");
  await first.done;
});

test("a reserva de quem morreu a forca nao vale", async () => {
  const running = start(["--memory", "20000", "sh", "-c", `echo +a >> ${dir}/log; exec sleep 5`]);
  await until(() => log().includes("+a"), "a tarefa comecar");
  running.child.kill("SIGKILL");
  assert.equal((await start(["--memory", "20000", "true"]).done).code, 0);
});

test("o teto do cgroup conta como memoria livre quando e menor que a da maquina, sem o cache de arquivos", async () => {
  const cgroup = join(dir, "cgroup");
  const usage = (anon) => writeFileSync(join(cgroup, "memory.stat"), `anon ${anon * 1024 * 1024}\nfile 9000000000\n`);
  mkdirSync(join(cgroup, "tarefa"), { recursive: true });
  writeFileSync(join(cgroup, "memory.max"), String(10_000 * 1024 * 1024));
  writeFileSync(join(cgroup, "tarefa/memory.max"), "max\n");
  writeFileSync(join(cgroup, "tarefa/memory.stat"), "anon 0\n");
  usage(7_000);
  const heavy = start(["--memory", "4000", "true"], { BRAID_CGROUP: join(cgroup, "tarefa") });
  await until(() => heavy.stderr().includes("pouca memoria livre (3000 MB"), "o aviso de memoria");
  usage(3_000);
  assert.equal((await heavy.done).code, 0);
});

test("passado o prazo, a falta de memoria so segura a tarefa enquanto outra pesada roda", async () => {
  const slots = { BRAID_HEAVY_SLOTS: "2", BRAID_SLOT_MEMORY_WAIT: "1" };
  const first = start(task("a", 3), slots);
  await until(() => log().includes("+a"), "a primeira comecar");
  available(1);
  const late = start(task("b", 0), slots);
  await Promise.all([first.done, late.done]);
  assert.deepEqual(log(), ["+a", "-a", "+b", "-b"]);
  assert.equal((await start(["true"], slots).done).code, 0);
});
