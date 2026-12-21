import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Supervisor, type SupervisedProcess } from "./supervisor";

/** A supervisao da sessao grafica (ADR 0065), com processos de verdade: o que cai volta, o que depende dele volta junto. */

let folder: string;
const started: Supervisor[] = [];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "agent-box-supervisor-"));
});

afterEach(async () => {
  for (const supervisor of started.splice(0)) await supervisor.stop();
  await rm(folder, { recursive: true, force: true });
});

/** Um processo que anota o pid a cada partida e fica de pe. */
function sleeper(name: string, extra: Partial<SupervisedProcess> = {}): SupervisedProcess {
  const script = `require("node:fs").appendFileSync(${JSON.stringify(pidsFile(name))}, process.pid + "\\n"); setInterval(() => {}, 1000);`;
  return { name, command: process.execPath, args: ["-e", script], env: {}, ...extra };
}

const pidsFile = (name: string) => join(folder, `PIDS_${name}`);

const pids = async (name: string): Promise<number[]> =>
  (await readFile(pidsFile(name), "utf8").catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .map(Number);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(condition: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const limit = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > limit) throw new Error("a condicao nao aconteceu no prazo");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function supervise(processes: SupervisedProcess[]): Supervisor {
  const supervisor = new Supervisor(processes, { minDelayMs: 20, maxDelayMs: 100, log: () => {} });
  started.push(supervisor);
  supervisor.start();
  return supervisor;
}

describe("a supervisao dos processos da tela", () => {
  it("sobe todos, e so diz que esta pronto quando a prova de cada um passa", async () => {
    const gate = join(folder, "gate");
    const supervisor = supervise([sleeper("x", { ready: async () => (await readFile(gate, "utf8").catch(() => "")) === "ok" })]);

    await until(async () => (await pids("x")).length === 1);
    expect(supervisor.up()).toBe(false);
    await writeFile(gate, "ok");
    await supervisor.ready(AbortSignal.timeout(5000));

    expect(supervisor.up()).toBe(true);
  });

  it("um processo que cai volta sozinho, numa geracao nova, sem derrubar os de que ele depende", async () => {
    const supervisor = supervise([sleeper("x"), sleeper("navegador", { needs: ["x"] })]);
    await supervisor.ready(AbortSignal.timeout(5000));
    await until(async () => (await pids("navegador")).length === 1 && (await pids("x")).length === 1);
    const generation = supervisor.generation("navegador");

    process.kill((await pids("navegador"))[0] as number, "SIGKILL");
    await until(async () => (await pids("navegador")).length === 2);
    await supervisor.ready(AbortSignal.timeout(5000));

    expect(supervisor.generation("navegador")).toBe(generation + 1);
    expect(await pids("x")).toHaveLength(1);
  });

  it("quando cai aquele de que os outros dependem, eles reiniciam junto", async () => {
    const supervisor = supervise([sleeper("x"), sleeper("navegador", { needs: ["x"] })]);
    await supervisor.ready(AbortSignal.timeout(5000));
    await until(async () => (await pids("navegador")).length === 1 && (await pids("x")).length === 1);
    const [browser] = await pids("navegador");

    process.kill((await pids("x"))[0] as number, "SIGKILL");
    await until(async () => (await pids("x")).length === 2 && (await pids("navegador")).length === 2);

    expect(alive(browser as number)).toBe(false);
  });

  it("stop encerra todos, pede a saida do jeito de cada um e nao reinicia ninguem", async () => {
    const asked: string[] = [];
    const supervisor = supervise([
      sleeper("x"),
      sleeper("navegador", {
        needs: ["x"],
        quit: async () => {
          asked.push("navegador");
          process.kill((await pids("navegador"))[0] as number, "SIGTERM");
        },
      }),
    ]);
    await supervisor.ready(AbortSignal.timeout(5000));
    await until(async () => (await pids("navegador")).length === 1 && (await pids("x")).length === 1);
    const all = [...(await pids("x")), ...(await pids("navegador"))];

    await supervisor.stop();
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(asked).toEqual(["navegador"]);
    expect(all.filter(alive)).toEqual([]);
    expect(await pids("x")).toHaveLength(1);
    expect(await pids("navegador")).toHaveLength(1);
  });

  it("um comando que nao existe e tentado de novo com espera, sem derrubar quem supervisiona", async () => {
    let attempts = 0;
    const supervisor = supervise([{ name: "x", command: join(folder, "nao-existe"), args: [], env: {}, prepare: async () => {
      attempts += 1;
    } }]);

    await until(() => attempts >= 3);

    expect(supervisor.up()).toBe(false);
    await expect(supervisor.ready(AbortSignal.timeout(100))).rejects.toThrow();
  });
});
