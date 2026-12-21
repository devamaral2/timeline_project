import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTurnHost, type TurnHost } from "../chat-turn/test-host";
import { startFakeHttpMcp, type FakeHttpServer } from "../general-agent/mcp/testing/fake-http-server";
import { enqueueRoleTurn, roleTurnOptions } from "../general-agent/testing";
import type { RunTokenIssuer } from "../run-token/run-token-issuer";
import type { ComputerAnswer, ComputerClient } from "./computer-client";

/**
 * A execucao do `coder` na nuvem (ADR 0064), pelo laco de verdade do worker: o auth de mentira liga o computador e o box de mentira
 * atende no endereco que so o auth conhece.
 */
let host: TurnHost;
const boxes: FakeHttpServer[] = [];
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(() => host.reset());
afterEach(async () => {
  for (const box of boxes.splice(0)) await box.close();
});

const issuer: RunTokenIssuer = { lease: () => ({ token: async () => "token-do-auth", refused: new AbortController().signal, close: () => undefined }) };

async function fakeBox() {
  const box = await startFakeHttpMcp([{ name: "bash", description: "Run a command", call: () => ({ content: [{ type: "text", text: "ok" }] }) }]);
  boxes.push(box);
  return { ...box, address: new URL(box.url).origin };
}

function fakeComputers(script: () => ComputerAnswer) {
  const calls: string[] = [];
  const client: ComputerClient = {
    async use(userId, useId) {
      const answer = script();
      calls.push(`use ${userId} ${useId} ${answer.state}`);
      return answer;
    },
    async release(userId, useId) {
      calls.push(`release ${userId} ${useId}`);
    },
  };
  return { client, calls };
}

async function coderTurn(computers: ComputerClient) {
  const model = await createFauxModel();
  const seen: ReturnType<typeof systemSeenBy>[] = [];
  model.faux.setResponses([
    ((context: Parameters<typeof systemSeenBy>[0]) => {
      seen.push(systemSeenBy(context));
      return model.ai.fauxAssistantMessage("pronto");
    }) as never,
  ]);
  const id = await enqueueRoleTurn(host.store, { userId: "u1", projectId: "proj-a" });
  const options = roleTurnOptions(model, {
    yes: { code: 0.99 },
    environment: { box: { computers, timing: { pollMs: 5, deferMs: 30 } }, runTokenIssuer: issuer },
  });
  return { id, seen, turn: () => host.runTurn(id, options) };
}

const payloadsOf = async (id: string, type: string) => (await host.log(id)).filter((entry) => entry.type === type).map((entry) => entry.payload);

describe("a execucao do coder acorda o computador antes de usar as ferramentas", () => {
  it("espera ligar, fala com o box no endereco que recebeu e encerra o uso no fim", async () => {
    const box = await fakeBox();
    const answers: ComputerAnswer[] = [{ state: "waking" }, { state: "waking" }, { state: "running", address: box.address }];
    const computers = fakeComputers(() => answers.shift() ?? { state: "running", address: box.address });
    const { id, seen, turn } = await coderTurn(computers.client);

    const finished = await turn();

    expect(finished.status).toBe("succeeded");
    expect(seen[0]?.tools).toContain("bash");
    expect(await payloadsOf(id, "computer.state")).toEqual([{ state: "waking" }, { state: "ready" }]);
    expect(computers.calls).toEqual([`use u1 ${id} waking`, `use u1 ${id} waking`, `use u1 ${id} running`, `release u1 ${id}`]);
    expect(box.headers[0]?.authorization).toBe("Bearer token-do-auth");
  });

  it("sem vaga, volta a fila sem gastar tentativa nem chamar o modelo, e segue quando a vaga abre", async () => {
    const box = await fakeBox();
    let free = false;
    const computers = fakeComputers(() => (free ? { state: "running", address: box.address } : { state: "waiting", awake: 3, max: 3 }));
    const { id, seen, turn } = await coderTurn(computers.client);

    const waiting = await turn();

    expect(waiting.status).toBe("queued");
    expect(seen).toEqual([]);
    expect(await payloadsOf(id, "progress")).toEqual([]);
    expect(box.headers).toEqual([]);

    // Cada volta a fila nao escreve nada no log (nem `run.*`): uma espera longa nao enche a conversa de avisos.
    const logged = (await host.store.log.read(id)).map((entry) => entry.type);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await turn()).status).toBe("queued");
    expect((await host.store.log.read(id)).map((entry) => entry.type)).toEqual(logged);
    free = true;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const finished = await turn();

    expect(finished.status).toBe("succeeded");
    expect(seen[0]?.tools).toContain("bash");
    expect(await payloadsOf(id, "computer.state")).toEqual([{ state: "waiting", awake: 3, max: 3 }, { state: "ready" }]);
    expect(await payloadsOf(id, "routing.decision")).toHaveLength(1);
    expect(computers.calls.filter((call) => call.startsWith("release"))).toEqual([`release u1 ${id}`]);
  });

  it("nao ligou: a execucao segue como researcher (box_unavailable) e a conversa diz", async () => {
    const computers = fakeComputers(() => ({ state: "start_failed" }));
    const { id, seen, turn } = await coderTurn(computers.client);

    const finished = await turn();

    expect(finished.status).toBe("succeeded");
    expect(seen[0]?.tools).not.toContain("bash");
    expect(await payloadsOf(id, "computer.state")).toEqual([{ state: "start_failed" }]);
    expect(await payloadsOf(id, "role.applied")).toEqual([{ requested: "coder", applied: "researcher", reason: "box_unavailable" }]);
  });

  it("cancelada enquanto espera vaga, a execucao acaba cancelada", async () => {
    const computers = fakeComputers(() => ({ state: "waiting", awake: 1, max: 1 }));
    const { id, turn } = await coderTurn(computers.client);
    expect((await turn()).status).toBe("queued");

    await host.store.jobs.requestCancel(id, "u1");

    expect((await host.store.runs.get(id))?.status).toBe("cancelled");
    // Cancelada na fila, o worker nao roda mais: o uso nao e encerrado por ele, e vence sozinho no auth (2 minutos).
    expect(computers.calls.filter((call) => call.startsWith("release"))).toEqual([]);
  });
});
