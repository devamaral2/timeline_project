import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { Task } from "@repo/domain";
import { loadAppMigrations, openAppDatabase, openUpToDateAppDatabase, SqliteTaskRepository } from "@repo/domain/persistence";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { type Launched, launch } from "./launch";

/**
 * O entrypoint REAL do container (scripts/supervisor/entrypoint.mjs) subindo a API e o worker de verdade, construidos,
 * sobre bancos temporarios (#350): uma unica rodada de migrations antes dos processos, fail-fast, desligamento limpo e os
 * dois processos mexendo nos dois bancos ao mesmo tempo. E tambem a fumaca do build: o que roda aqui e `node dist/...`.
 */

const root = resolve(__dirname, "../..");
const entrypoint = join(root, "scripts/supervisor/entrypoint.mjs");
const KEY = "supervisor-test-key-with-32-characters!!";

let dir: string;
let appPath: string;
let agentsPath: string;
let port: number;
const running: Launched[] = [];

beforeAll(() => {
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
  AUTH_INTERNAL_SERVICE_KEY: KEY,
  AGENT_FILES_DIR: join(dir, "agent-files"),
  AI_AUTOMATION: "off",
  // O `.env.local` da raiz nao vale aqui: um valor ja definido (mesmo vazio) ganha dele.
  OPENROUTER_API_KEY: "",
  ANTHROPIC_API_KEY: "",
  OPENAI_API_KEY: "",
  HERMES_API_KEY: "",
  JEV_API_KEY: "",
  MCP_TOKEN: "",
  WORKER_AGENTS_POLL_MS: "50",
  WORKER_DEPLOY_SWEEP_MS: "100",
  SUPERVISOR_KILL_AFTER_MS: "15000",
  ...extra,
});

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "entrypoint-"));
  appPath = join(dir, "api.sqlite");
  agentsPath = join(dir, "agents.sqlite");
  port = await freePort();
});
afterEach(() => {
  for (const each of running.splice(0)) each.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

function boot(extra: Record<string, string> = {}): Launched {
  const launched = launch(process.execPath, [entrypoint], processEnv(extra), root);
  running.push(launched);
  return launched;
}
async function bootAndWait(): Promise<{ supervisor: Launched; apiPid: number; workerPid: number }> {
  const supervisor = boot();
  await supervisor.waitForOutput("API ouvindo");
  await supervisor.waitForOutput("Worker pronto");
  const pid = (name: string) => Number(new RegExp(`${name} iniciado \\(pid (\\d+)\\)`).exec(supervisor.output())?.[1]);
  return { supervisor, apiPid: pid("api"), workerPid: pid("worker") };
}
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const count = (text: string, part: string) => text.split(part).length - 1;

describe("a subida", () => {
  test("migra app.db e agents.db uma unica vez, nessa ordem, antes de a API e o worker abrirem os arquivos", async () => {
    const { supervisor } = await bootAndWait();
    const output = supervisor.output();

    expect(count(output, "[migrate] Migrations aplicadas:")).toBe(2);
    const appAt = output.indexOf(`[migrate] app.db ${appPath}`);
    const agentsAt = output.indexOf(`[migrate] agents.db ${agentsPath}`);
    const doneAt = output.indexOf("[migrate] pronto");
    expect(appAt).toBeGreaterThan(-1);
    expect(agentsAt).toBeGreaterThan(appAt);
    expect(doneAt).toBeGreaterThan(agentsAt);
    // So depois do passo de migrations os servicos nascem, e nenhum deles migra.
    for (const marker of ["api iniciado", "worker iniciado", "API ouvindo", "Worker pronto"]) {
      expect(output.indexOf(marker), marker).toBeGreaterThan(doneAt);
    }

    // Os dois bancos abrem como "ja migrados", e a API responde (sem sessao, 401 e a prova de que subiu e validou o ambiente).
    openUpToDateAppDatabase(appPath).close();
    openUpToDateAgentsDatabase(agentsPath).close();
    expect((await fetch(`http://127.0.0.1:${port}/api/tasks`)).status).toBe(401);

    supervisor.kill("SIGTERM");
    expect((await supervisor.exit()).code).toBe(0);
  });

  test("a API e o worker, sozinhos, recusam um banco que ninguem migrou (so o entrypoint migra)", async () => {
    for (const app of ["apps/api/dist/main.js", "apps/worker/dist/main.js"]) {
      const alone = launch(process.execPath, [join(root, app)], processEnv(), root);
      running.push(alone);

      const { code } = await alone.exit();

      expect(code, `${app}: ${alone.output()}`).not.toBe(0);
      expect(alone.output()).toContain("does not exist; run the migrations first");
    }

    openAppDatabase(appPath, { migrations: loadAppMigrations().slice(0, -1) }).close();
    openAgentsDatabase(agentsPath).close();
    for (const app of ["apps/api/dist/main.js", "apps/worker/dist/main.js"]) {
      const alone = launch(process.execPath, [join(root, app)], processEnv(), root);
      running.push(alone);

      const { code } = await alone.exit();

      expect(code, `${app}: ${alone.output()}`).not.toBe(0);
      expect(alone.output()).toContain("has pending migrations (0019_proveniencia_e_idempotencia.sql); run them first");
    }
  });

  test("uma migration que falha impede os dois processos de subir", async () => {
    // Um arquivo que nao e SQLite no lugar do app.db.
    execFileSync("sh", ["-c", `printf 'isto nao e um banco' > '${appPath}'`]);
    const supervisor = boot();

    const { code } = await supervisor.exit();

    expect(code).not.toBe(0);
    expect(supervisor.output()).toContain("passo migrate falhou");
    expect(supervisor.output()).not.toContain("api iniciado");
    expect(supervisor.output()).not.toContain("worker iniciado");
  });
});

describe("fail-fast", () => {
  test.each([
    ["o worker", "worker"],
    ["a API", "api"],
  ] as const)("se %s morre de repente, o outro e parado e o supervisor sai com erro", async (_label, victim) => {
    const { supervisor, apiPid, workerPid } = await bootAndWait();

    process.kill(victim === "api" ? apiPid : workerPid, "SIGKILL");
    const { code } = await supervisor.exit();

    expect(code).not.toBe(0);
    expect(supervisor.output()).toContain(`${victim} saiu sem ser pedido`);
    expect(alive(apiPid)).toBe(false);
    expect(alive(workerPid)).toBe(false);
  });
});

describe("desligamento", () => {
  test.each(["SIGTERM", "SIGINT"] as const)("%s propaga para a API e o worker, que fecham limpos, e o supervisor sai com 0", async (signal) => {
    const { supervisor, apiPid, workerPid } = await bootAndWait();

    supervisor.kill(signal);
    const result = await supervisor.exit();

    expect(result).toEqual({ code: 0, signal: null });
    expect(supervisor.output()).toContain(`enviando ${signal} a api`);
    expect(supervisor.output()).toContain(`enviando ${signal} a worker`);
    expect(supervisor.output()).not.toContain("saiu com erro durante o desligamento");
    expect(alive(apiPid)).toBe(false);
    expect(alive(workerPid)).toBe(false);
  });
});

describe("os dois processos nos dois bancos ao mesmo tempo", () => {
  test("o worker varre a execucao de deploy e recupera o job no agents.db enquanto outro cliente escreve nos dois bancos, sem SQLITE_BUSY", async () => {
    const { supervisor, apiPid, workerPid } = await bootAndWait();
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
        await queue.enqueueRun({ userId: "u1", kind: "demo", dedupeKey: `k-${index}` });
      });
      await Promise.all(writes);

      const deadline = Date.now() + 15_000;
      let interrupted = false;
      let requeued = false;
      while (Date.now() < deadline && !(interrupted && requeued)) {
        const swept = await queue.runs.get(stale.id);
        interrupted = swept?.status === "failed" && swept.phase === "interrupted";
        requeued = (await queue.runs.get(run.id))?.status === "queued" && (await queue.events.read(run.id)).some((event) => event.type === "job.lease_expired");
        if (!(interrupted && requeued)) await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      }

      expect(interrupted, "o worker interrompeu a execucao de deploy parada (agents.db)").toBe(true);
      expect(requeued, "o worker devolveu o job de lease vencido a fila (agents.db)").toBe(true);
      expect(alive(apiPid)).toBe(true);
      expect(alive(workerPid)).toBe(true);
      expect((await fetch(`http://127.0.0.1:${port}/api/tasks`)).status).toBe(401);
      expect(supervisor.output()).not.toMatch(/SQLITE_BUSY|database is locked|sweep failed|tick failed/);
    } finally {
      appDatabase.close();
      agentsDatabase.close();
    }

    supervisor.kill("SIGTERM");
    expect((await supervisor.exit()).code).toBe(0);
  });
});
