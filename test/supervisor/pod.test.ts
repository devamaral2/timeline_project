import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { Task } from "@repo/domain";
import { loadAppMigrations, openAppDatabase, openUpToDateAppDatabase, SqliteTaskRepository } from "@repo/domain/persistence";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
// @ts-expect-error: modulo .mjs sem tipos, o mesmo que os testes de `ops/production` usam.
import { podOf, probeCommand } from "../../ops/production/manifest.mjs";
import { type Launched, launch } from "./launch";

/**
 * Os pods da API e do worker (#453, ADR 0071) com processos e sinais de verdade: o passo de migrations, a API e o worker construidos, cada
 * um no proprio processo e com os comandos do manifesto (nenhum leva carregador do 1Password), sobre bancos
 * temporarios. O que e do Kubernetes (esperar o initContainer, reiniciar um pod so, parar o worker antes de migrar) esta no manifesto e
 * no deploy, conferidos em `ops/production/api-worker-pods.test.mjs` e `deploy-release.test.mjs`. E tambem a fumaca do build: o que roda aqui e `node dist/...`.
 */

const root = resolve(__dirname, "../..");

interface Container {
  name: string;
  command?: string[];
}
const apiPod = podOf("apps.template.yaml", "api") as { initContainers: Container[]; containers: Container[] };
const workerPod = podOf("apps.template.yaml", "worker") as { containers: Container[] };
const named = (name: string): Container => [...apiPod.initContainers, ...apiPod.containers, ...workerPod.containers].find((each) => each.name === name) as Container;

/** O comando do container sem o `node` na frente: o resto e o que o container roda. Nenhum leva carregador (#461). */
function nodeArgs(command: string[]): string[] {
  return command.slice(1);
}
/** A API e o CMD da imagem. */
const apiCommand = JSON.parse(/^CMD (\[.*\])$/m.exec(readFileSync(join(root, "apps/api/Dockerfile"), "utf8"))?.[1] ?? "[]") as string[];
const ARGS = {
  migrate: nodeArgs(named("migrate").command as string[]),
  api: nodeArgs(apiCommand),
  worker: nodeArgs(named("worker").command as string[]),
};
/** A sonda de vida do worker, como o kubelet a roda. */
const PROBE = probeCommand(named("worker"), "livenessProbe") as [string, string, string];

let dir: string;
let appPath: string;
let agentsPath: string;
let port: number;
let aliveFile: string;
const running: Launched[] = [];

beforeAll(() => {
  // Na bateria a etapa `build` acabou de gravar os `dist/`, e compilar aqui apagaria os que o e2e esta usando.
  if (process.env.BRAID_DIST_READY) return;
  // O build vem do cache do turbo: quase instantaneo quando nada mudou.
  execFileSync("pnpm", ["exec", "turbo", "run", "build", "--filter=@repo/api", "--filter=@repo/worker"], { cwd: root, stdio: "pipe", timeout: 230_000 });
}, 240_000);

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port: chosen } = server.address() as { port: number };
      server.close(() => resolvePort(chosen));
    });
  });
}

/** O ambiente de um processo de teste: so o que precisa, com os bancos temporarios e sem nenhuma chave de provedor. */
const processEnv = (extra: Record<string, string> = {}): Record<string, string | undefined> => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  NODE_ENV: "test",
  API_DATABASE_PATH: appPath,
  AGENTS_DATABASE_PATH: agentsPath,
  API_HOST: "127.0.0.1",
  API_PORT: String(port),
  // A API le o JWKS do auth para conferir o cracha; sem auth no ar os pedidos dela sao 401, e a subida nao depende dele.
  AUTH_SERVICE_URL: "http://127.0.0.1:1",
  AGENT_FILES_DIR: join(dir, "agent-files"),
  // O `.env.local` da raiz nao vale aqui: um valor ja definido (mesmo vazio) ganha dele.
  FREE_MODEL_API_KEY: "",
  WORKER_AGENTS_POLL_MS: "50",
  WORKER_DEPLOY_SWEEP_MS: "100",
  WORKER_ALIVE_FILE: aliveFile,
  ...extra,
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "pod-"));
  appPath = join(dir, "api.sqlite");
  agentsPath = join(dir, "agents.sqlite");
  aliveFile = join(dir, "worker-alive");
  port = await freePort();
});
afterEach(() => {
  for (const each of running.splice(0)) each.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

function start(name: keyof typeof ARGS, extra: Record<string, string> = {}): Launched {
  const launched = launch(process.execPath, ARGS[name], processEnv(extra), root);
  running.push(launched);
  return launched;
}

/** O initContainer: roda ate sair, e so um codigo 0 deixa o pod seguir. */
async function migrate(): Promise<{ code: number | null; output: string }> {
  const step = start("migrate");
  const { code } = await step.exit();
  return { code, output: step.output() };
}

async function startWorker(extra: Record<string, string> = {}): Promise<Launched> {
  const worker = start("worker", extra);
  await worker.waitForOutput("Worker pronto");
  return worker;
}
async function startApi(): Promise<Launched> {
  const api = start("api");
  await api.waitForOutput("API ouvindo");
  return api;
}
async function startPod(extra: Record<string, string> = {}): Promise<{ api: Launched; worker: Launched }> {
  expect((await migrate()).code).toBe(0);
  const [api, worker] = await Promise.all([startApi(), startWorker(extra)]);
  return { api, worker };
}

/** Sem sessao, 401: a prova de que a API esta de pe e validou o ambiente. */
const apiStatus = async () => (await fetch(`http://127.0.0.1:${port}/api/tasks`)).status;
const healthy = () => spawnSync(PROBE[0], [PROBE[1], PROBE[2]], { env: processEnv() as NodeJS.ProcessEnv }).status === 0;
/** Envelhece o sinal de vida: so um laco que ainda roda o renova. */
const age = () => {
  const old = new Date(Date.now() - 10 * 60_000);
  utimesSync(aliveFile, old, old);
};
/** O processo esta no estado "parado" (T) do Linux: o kernel ja o tirou da CPU, e nada mais roda nele. */
const stopped = (pid: number | undefined): boolean => /^\d+ \(.*\) [Tt] /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
const sleep = (ms: number) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(`${what} nao veio em ${timeoutMs} ms`);
}
const count = (text: string, part: string) => text.split(part).length - 1;

describe("a subida", () => {
  test("o passo de migrations aplica app.db e agents.db uma vez, nessa ordem; a API e o worker so abrem", async () => {
    const step = await migrate();

    expect(step.code).toBe(0);
    expect(count(step.output, "[migrate] Migrations aplicadas:")).toBe(2);
    const appAt = step.output.indexOf(`[migrate] app.db ${appPath}`);
    const agentsAt = step.output.indexOf(`[migrate] agents.db ${agentsPath}`);
    expect(appAt).toBeGreaterThan(-1);
    expect(agentsAt).toBeGreaterThan(appAt);
    expect(step.output.indexOf("[migrate] pronto")).toBeGreaterThan(agentsAt);

    const [api, worker] = await Promise.all([startApi(), startWorker()]);

    expect(`${api.output()}${worker.output()}`).not.toContain("Migrations aplicadas");
    expect(await apiStatus()).toBe(401);
  });

  test("a API e o worker recusam um banco que ninguem migrou (so o passo de migrations migra)", async () => {
    for (const app of ["api", "worker"] as const) {
      const alone = start(app);

      const { code } = await alone.exit();

      expect(code, `${app}: ${alone.output()}`).not.toBe(0);
      expect(alone.output()).toContain("does not exist; run the migrations first");
    }

    openAppDatabase(appPath, { migrations: loadAppMigrations().slice(0, -1) }).close();
    openAgentsDatabase(agentsPath).close();
    for (const app of ["api", "worker"] as const) {
      const alone = start(app);

      const { code } = await alone.exit();

      expect(code, `${app}: ${alone.output()}`).not.toBe(0);
      const last = loadAppMigrations().at(-1)?.name;
      expect(alone.output()).toContain(`has pending migrations (${last}); run them first`);
    }
  });

  test("uma migration que falha faz o passo sair com erro, e o Kubernetes nao sobe a API", async () => {
    // Um arquivo que nao e SQLite no lugar do app.db.
    execFileSync("sh", ["-c", `printf 'isto nao e um banco' > '${appPath}'`]);

    const step = await migrate();

    expect(step.code).not.toBe(0);
    expect(step.output).toContain("[migrate] falhou");
  });
});

describe("cada um cai e volta por conta propria", () => {
  test("o worker morre: a API continua respondendo, a sonda do worker falha, e so ele volta", async () => {
    const { worker } = await startPod();
    expect(healthy()).toBe(true);

    worker.kill("SIGKILL");
    await worker.exit();
    age();
    await sleep(200);

    expect(healthy()).toBe(false);
    expect(await apiStatus()).toBe(401);

    await startWorker();
    await until(healthy, "o sinal de vida do worker novo");
    expect(await apiStatus()).toBe(401);
  });

  test("a API morre: o worker continua rodando o laco, e so ela volta", async () => {
    const { api } = await startPod();

    api.kill("SIGKILL");
    await api.exit();
    age();

    await until(healthy, "o laco do worker sem a API");
    await startApi();
    expect(await apiStatus()).toBe(401);
  });

  test("o laco do worker para com o processo vivo: a sonda falha, e volta quando o laco volta", async () => {
    const { worker } = await startPod();
    // "Worker pronto" sai antes de a primeira rodada do laco terminar: so depois dela o arquivo de vida existe. Congelar antes
    // deixa o `age()` sem arquivo para envelhecer (ENOENT), o que acontece quando a CPU esta disputada.
    await until(healthy, "o primeiro sinal de vida do worker");

    // Congelado: o processo existe, o trabalho parou. `kill` so entrega o sinal; o processo pode escrever o arquivo de novo ate o
    // kernel o parar de fato, e essa escrita refaria o sinal depois do `age()`. Por isso se espera o estado "parado" antes de envelhecer.
    worker.kill("SIGSTOP");
    await until(() => stopped(worker.child.pid), "o worker parado pelo SIGSTOP");
    age();
    await sleep(300);
    expect(healthy()).toBe(false);
    expect(worker.child.exitCode).toBeNull();

    worker.kill("SIGCONT");
    await until(healthy, "o laco descongelado");
  });
});

describe("desligamento", () => {
  let router: Server | undefined;
  afterEach(() => {
    router?.closeAllConnections();
    router?.close();
    router = undefined;
  });

  /** Uma roteadora que recebe o pedido e nunca responde: o turno de conversa fica em andamento. */
  async function silentRouter(): Promise<{ env: Record<string, string>; asked: () => boolean }> {
    let asked = false;
    router = createHttpServer(() => {
      asked = true;
    });
    const routerPort = await freePort();
    await new Promise<void>((resolveListen) => router?.listen(routerPort, "127.0.0.1", resolveListen));
    const env = {
      FREE_MODEL_API_KEY: "chave-de-teste",
      POD_TEST_ROUTER_URL: `http://127.0.0.1:${routerPort}`,
      NODE_OPTIONS: `--import=${pathToFileURL(resolve(__dirname, "roteadora-desviada.mjs")).href}`,
    };
    return { env, asked: () => asked };
  }

  test.each(["SIGTERM", "SIGINT"] as const)("%s em cada um: os dois saem com 0, e o job em andamento volta para a fila sem gastar tentativa", async (signal) => {
    const silent = await silentRouter();
    const { api, worker } = await startPod(silent.env);
    const agentsDatabase = openUpToDateAgentsDatabase(agentsPath);
    try {
      const queue = new AgentsStore(agentsDatabase);
      // Um pedido do uso gratis: sem registro nem chave, o turno falha antes da roteadora e nao ha job em andamento (#491).
      const usage = { credential: "free", provider: "openrouter", model: "openai/gpt-oss-20b", limit: 1 } as const;
      const { run } = await queue.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "o que tenho para hoje?", route: "steps" }, usage });
      await until(silent.asked, "o turno em andamento");
      expect((await queue.runs.get(run.id))?.status).toBe("running");

      api.kill(signal);
      worker.kill(signal);

      expect(await api.exit()).toEqual({ code: 0, signal: null });
      expect(await worker.exit()).toEqual({ code: 0, signal: null });
      expect((await queue.runs.get(run.id))?.status).toBe("queued");
      const job = agentsDatabase.handle.prepare("SELECT status, attempts FROM agent_jobs WHERE run_id = ?").get(run.id);
      expect(job).toEqual({ status: "queued", attempts: 0 });
    } finally {
      agentsDatabase.close();
    }
  });
});

describe("os dois processos nos dois bancos ao mesmo tempo", () => {
  test("o worker varre a execucao de deploy e recupera o job no agents.db enquanto outro cliente escreve nos dois bancos, sem SQLITE_BUSY", async () => {
    const { api, worker } = await startPod();
    const appDatabase = openUpToDateAppDatabase(appPath);
    const agentsDatabase = openUpToDateAgentsDatabase(agentsPath);
    try {
      const tasks = new SqliteTaskRepository(appDatabase);
      const queue = new AgentsStore(agentsDatabase, { leaseMs: 5 });
      // O relogio do cliente que relata a execucao parada: ha 11 minutos.
      const past = new AgentsStore(agentsDatabase, { now: () => new Date(Date.now() - 11 * 60_000) });
      const snapshot = {
        commit: "abc", message: "m", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z", finishedAt: null, status: "running", conclusion: null,
        sessions: [{ id: "checks", title: "Verificacoes", steps: [{ id: "unit", name: "unit", state: "running", light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0 }] }],
      } as const;

      // O agents.db: uma execucao de deploy parada ha 11 minutos, que a feature `reported-runs` do worker deve interromper.
      const { run: stale } = await past.recordRun({ userId: "u1", kind: "deploy", externalKey: "stale", phase: "running", payload: structuredClone(snapshot) });
      // O agents.db: um job pego com lease de 5 ms e abandonado, que o contexto `agents` do worker deve devolver a fila.
      const { run } = await queue.enqueueRun({ userId: "u1", kind: "demo" });
      await queue.jobs.claim(["demo"], 1);

      // Enquanto isso, o cliente do teste escreve nos dois arquivos sem parar, como a API o fara.
      const writes = Array.from({ length: 40 }, async (_unused, index) => {
        await queue.recordRun({ userId: "u1", kind: "deploy", externalKey: `live-${index}`, phase: "running", payload: structuredClone(snapshot) });
        await tasks.save(Task.create({ userId: "u1", name: `Tarefa ${index}`, status: "todo" }));
        // Cada pessoa tem um teto de execucoes abertas: a fila recebe de varias.
        await queue.enqueueRun({ userId: `w${Math.floor(index / 10)}`, kind: "demo", dedupeKey: `k-${index}` });
      });
      await Promise.all(writes);

      const deadline = Date.now() + 15_000;
      let interrupted = false;
      let requeued = false;
      while (Date.now() < deadline && !(interrupted && requeued)) {
        const swept = await queue.runs.get(stale.id);
        interrupted = swept?.status === "failed" && swept.phase === "interrupted";
        requeued = (await queue.runs.get(run.id))?.status === "queued" && (await queue.log.read(run.id)).some((event) => event.type === "job.lease_expired");
        if (!(interrupted && requeued)) await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      }

      expect(interrupted, "o worker interrompeu a execucao de deploy parada (agents.db)").toBe(true);
      expect(requeued, "o worker devolveu o job de lease vencido a fila (agents.db)").toBe(true);
      expect(api.child.exitCode).toBeNull();
      expect(worker.child.exitCode).toBeNull();
      expect(await apiStatus()).toBe(401);
      expect(`${api.output()}${worker.output()}`).not.toMatch(/SQLITE_BUSY|database is locked|sweep failed|tick failed/);
    } finally {
      appDatabase.close();
      agentsDatabase.close();
    }
  });
});
