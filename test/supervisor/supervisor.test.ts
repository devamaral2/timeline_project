import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { type Launched, launch } from "./launch";

/**
 * O supervisor (scripts/supervisor/supervisor.mjs) com servicos de mentira, em processos de verdade e com sinais de
 * verdade: a ordem dos passos, o fail-fast, o desligamento limpo e o prazo do SIGKILL. O entrypoint real, com a API e o
 * worker de verdade, esta em `entrypoint.test.ts`.
 */

const root = resolve(__dirname, "../..");
const fixture = join(__dirname, "fixtures/run-supervisor.mjs");

interface Entry {
  name: string;
  args: string[];
}
let dir: string;
let trailFile: string;
const running: Launched[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supervisor-"));
  trailFile = join(dir, "trail.txt");
});
afterEach(() => {
  for (const each of running.splice(0)) each.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

const trail = (): string[] => {
  try {
    return readFileSync(trailFile, "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};

function supervise(config: { steps?: Entry[]; services?: Entry[]; killAfterMs?: number }): Launched {
  const launched = launch(process.execPath, [fixture], { PATH: process.env.PATH, TRAIL_FILE: trailFile, SUPERVISOR_FIXTURE: JSON.stringify(config) }, root);
  running.push(launched);
  return launched;
}
const forever = (name: string, ms = "0"): Entry => ({ name, args: ["forever", ms] });

describe("passos antes dos servicos", () => {
  test("roda os passos um de cada vez, em ordem, e so entao sobe os servicos", async () => {
    const supervisor = supervise({
      steps: [{ name: "app-db", args: ["exit", "150", "0"] }, { name: "agents-db", args: ["exit", "50", "0"] }],
      services: [forever("api"), forever("worker")],
    });

    // Os servicos sobem juntos: esperar so um deixava o outro fora do rastro quando a maquina estava carregada.
    await supervisor.waitForOutput(/\[api\] start/);
    await supervisor.waitForOutput(/\[worker\] start/);
    const lines = trail().map((line) => line.replace(/ pid=\d+/, ""));
    // Cada passo termina antes de o seguinte nascer, e os dois passos antes de o primeiro servico; os servicos sobem juntos.
    expect(lines.slice(0, 4)).toEqual(["app-db start", "app-db exit 0", "agents-db start", "agents-db exit 0"]);
    expect(lines.slice(4).sort()).toEqual(["api start", "worker start"]);

    supervisor.kill("SIGTERM");
    expect(await supervisor.exit()).toEqual({ code: 0, signal: null });
  });

  test("um passo que falha para tudo: nenhum servico sobe e o codigo e o do passo", async () => {
    const supervisor = supervise({ steps: [{ name: "app-db", args: ["exit", "10", "7"] }], services: [forever("api"), forever("worker")] });

    expect(await supervisor.exit()).toEqual({ code: 7, signal: null });
    expect(trail().map((line) => line.replace(/ pid=\d+/, ""))).toEqual(["app-db start", "app-db exit 7"]);
  });
});

describe("fail-fast", () => {
  test.each([
    ["a API", "api", "worker"],
    ["o worker", "worker", "api"],
  ])("se %s sai de repente, mesmo com codigo 0, o outro leva SIGTERM e o supervisor sai com erro", async (_label, dying, survivor) => {
    const supervisor = supervise({
      services: [
        { name: dying, args: ["exit", "200", "0"] },
        forever(survivor),
      ].sort((a) => (a.name === "api" ? -1 : 1)),
    });

    const { code } = await supervisor.exit();

    expect(code).not.toBe(0);
    expect(trail()).toContain(`${survivor} SIGTERM`);
    expect(supervisor.output()).toContain(`${dying} saiu sem ser pedido`);
  });

  test("o codigo de erro do servico que caiu e o do supervisor", async () => {
    const supervisor = supervise({ services: [{ name: "api", args: ["exit", "100", "5"] }, forever("worker")] });

    expect((await supervisor.exit()).code).toBe(5);
  });
});

describe("desligamento", () => {
  test.each(["SIGTERM", "SIGINT"] as const)("%s vai para os dois servicos e o supervisor sai com 0", async (signal) => {
    const supervisor = supervise({ services: [forever("api"), forever("worker")] });
    await supervisor.waitForOutput(/\[worker\] start/);
    await supervisor.waitForOutput(/\[api\] start/);

    supervisor.kill(signal);
    const result = await supervisor.exit();

    expect(result).toEqual({ code: 0, signal: null });
    expect(trail()).toEqual(expect.arrayContaining([`api ${signal}`, `worker ${signal}`]));
  });

  test("um segundo sinal durante o desligamento e ignorado", async () => {
    const supervisor = supervise({ services: [forever("api", "400"), forever("worker", "400")] });
    await supervisor.waitForOutput(/\[worker\] start/);

    supervisor.kill("SIGTERM");
    await supervisor.waitForOutput("SIGTERM recebido");
    supervisor.kill("SIGINT");

    expect((await supervisor.exit()).code).toBe(0);
    expect(supervisor.output()).toContain("SIGINT ignorado");
    expect(trail().filter((line) => line.endsWith("SIGINT"))).toEqual([]);
  });

  test("quem nao sai no prazo leva SIGKILL e o supervisor sai com erro", async () => {
    const supervisor = supervise({ services: [{ name: "api", args: ["deaf"] }, forever("worker")], killAfterMs: 400 });
    await supervisor.waitForOutput(/\[api\] start/);
    await supervisor.waitForOutput(/\[worker\] start/);

    supervisor.kill("SIGTERM");
    const { code } = await supervisor.exit();

    expect(code).not.toBe(0);
    expect(supervisor.output()).toContain("api nao saiu em 400 ms; SIGKILL");
  });

  test("um servico que sai com erro durante o desligamento pedido faz o supervisor sair com erro", async () => {
    const supervisor = supervise({ services: [{ name: "api", args: ["crash-on-term", "10"] }, forever("worker")] });
    await supervisor.waitForOutput(/\[api\] start/);
    await supervisor.waitForOutput(/\[worker\] start/);

    supervisor.kill("SIGTERM");

    expect((await supervisor.exit()).code).toBe(3);
  });
});
