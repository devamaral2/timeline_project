import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { createFauxModel, openRoleHarness, startHoldingProxy, text, waitFor, type HoldingProxy, type RoleHarness } from "./harness";

/**
 * O codemode no agente com papel do worker, de ponta a ponta (ADR 0054): o `AgentWorker`, o handler do `chat-turn` e um MCP do
 * app de mentira (que anota o cabecalho de cada requisicao) com o provedor roteirizado. A retomada repete o script inteiro: as
 * chamadas de dentro tem de levar as mesmas chaves `<runId>:<toolCallId>:<n>` nas duas tentativas.
 */
const SECRET = "r".repeat(40);
const SCRIPT = `
const [a, b] = await Promise.all([tools.read_item({ name: "a" }), tools.read_item({ name: "b" })]);
return { first: a, second: b };`;

let app: FakeHttpServer;
let proxy: HoldingProxy;
let harness: RoleHarness;

beforeEach(async () => {
  app = await startFakeHttpMcp([
    {
      name: "read_item",
      description: "Read an item",
      inputSchema: { type: "object", properties: { name: { type: "string" } } },
      annotations: { readOnlyHint: true },
      call: (args) => text(`item-${String(args.name)}`),
    },
  ]);
  proxy = await startHoldingProxy(app.url, "read_item");
  harness = await openRoleHarness();
});
afterEach(async () => {
  await proxy.close();
  await harness.close();
  await app.close();
});

const keysOf = (server: FakeHttpServer): string[] => server.headers.map((headers) => headers["idempotency-key"] as string | undefined).filter((key): key is string => key !== undefined);

describe("a retomada de um script do codemode", () => {
  it("o worker some no meio do script, o que assume repete o script: as chamadas repetidas levam as mesmas chaves e o resultado e o mesmo", async () => {
    const model = await createFauxModel();
    const { faux, ai } = model;
    const options = harness.options(model, { yes: { web: 0.99 }, environment: { appMcpUrl: proxy.url, runToken: { secret: SECRET } } });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("codemode", { code: SCRIPT }, { id: "call-7" })], { stopReason: "toolUse" })]);
    const id = await harness.enqueue({ userId: "u1" });

    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => proxy.held() === 1);

    await harness.expireLease();
    faux.setResponses([ai.fauxAssistantMessage("Li os dois itens.")]);
    const workerB = harness.worker(options);
    await workerB.tick();
    await workerB.idle();

    expect(await harness.store.runs.get(id)).toMatchObject({ status: "succeeded", result: { text: "Li os dois itens." } });
    expect(await harness.store.jobs.forRun(id)).toMatchObject({ attempts: 1, interruptions: 1 });
    // Cada tentativa fez as duas leituras (cada chamada MCP abre varias requisicoes com a mesma chave): as chaves sao as mesmas.
    const keys = keysOf(app);
    expect([...new Set(keys)].sort()).toEqual([`${id}:call-7:1`, `${id}:call-7:2`]);
    const perKey = (key: string) => keys.filter((candidate) => candidate === key).length;
    expect(perKey(`${id}:call-7:1`)).toBe(perKey(`${id}:call-7:2`));
    expect(perKey(`${id}:call-7:1`) % 2).toBe(0);
    // O resultado gravado e o da retomada, com o manifesto dizendo de qual chamada veio cada valor.
    const result = ((await harness.store.log.transcript(id)) as { role: string; content: { type: string; text?: string }[] }[]).find((message) => message.role === "toolResult");
    const output = (result?.content ?? []).map((block) => block.text ?? "").join("\n");
    expect(output).toContain('{"first":"item-a","second":"item-b"}');
    expect(output).toContain('$.first = "item-a" <- #1');
    expect(output).toContain('$.second = "item-b" <- #2');
    proxy.release();
    await workerA.idle();
  });
});
