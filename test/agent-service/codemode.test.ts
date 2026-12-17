import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/agent-service/src/mcp/testing/fake-http-server";
import { chaosSocket, type Harness, openHarness, runUntilSettled, text } from "./harness";

/**
 * O codemode pelo servico, de ponta a ponta (ADR 0054): o worker, o servico e um MCP do app de mentira (que anota o cabecalho de
 * cada requisicao) ligados por WebSocket de verdade, com o provedor roteirizado. A retomada repete o script inteiro: as chamadas de
 * dentro tem de levar as mesmas chaves `<runId>:<toolCallId>:<n>` nas duas tentativas.
 */
const SECRET = "r".repeat(40);
const SCRIPT = `
const [a, b] = await Promise.all([tools.read_item({ name: "a" }), tools.read_item({ name: "b" })]);
return { first: a, second: b };`;

let app: FakeHttpServer;
let harness: Harness;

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
  harness = await openHarness({ appMcpUrl: app.url }, { runTokenSecret: SECRET });
});
afterEach(async () => {
  await harness.close();
  await app.close();
});

const keysOf = (server: FakeHttpServer): string[] => server.headers.map((headers) => headers["idempotency-key"] as string | undefined).filter((key): key is string => key !== undefined);

describe("a retomada de um script do codemode", () => {
  it("cai antes do persisted do resultado, retoma e repete o script: as chamadas repetidas levam as mesmas chaves e o resultado e o mesmo", async () => {
    const { run } = await harness.store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
    const { faux, ai } = harness.service.faux;
    const call = () => ai.fauxAssistantMessage([ai.fauxToolCall("codemode", { code: SCRIPT }, { id: "call-7" })], { stopReason: "toolUse" });
    faux.setResponses([call(), ai.fauxAssistantMessage("Fala que o worker nao recebeu."), ai.fauxAssistantMessage("Li os dois itens.")]);
    let fallen = false;
    const crash = chaosSocket({
      dropIncoming: (message) => {
        fallen ||= message.type === "message" && (message.message as { role: string }).role === "toolResult";
        return fallen;
      },
    });
    const handler = harness.handler({ socket: (attempt) => (attempt === 1 ? crash : undefined), setup: { capabilities: [], role: "researcher", userId: "u1" } });

    const done = await runUntilSettled(harness.store, handler, run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "Li os dois itens.", resumed: true } });
    expect((await harness.store.jobs.forRun(run.id))?.attempts).toBe(2);
    // Cada tentativa fez as duas leituras (cada chamada MCP abre varias requisicoes com a mesma chave): as chaves sao as mesmas.
    const keys = keysOf(app);
    expect([...new Set(keys)].sort()).toEqual([`${run.id}:call-7:1`, `${run.id}:call-7:2`]);
    const perKey = (key: string) => keys.filter((candidate) => candidate === key).length;
    expect(perKey(`${run.id}:call-7:1`)).toBe(perKey(`${run.id}:call-7:2`));
    expect(perKey(`${run.id}:call-7:1`) % 2).toBe(0);
    // O resultado gravado e o da retomada, com o manifesto dizendo de qual chamada veio cada valor.
    const result = ((await harness.store.log.transcript(run.id)) as { role: string; content: { type: string; text?: string }[] }[]).find((message) => message.role === "toolResult");
    const output = (result?.content ?? []).map((block) => block.text ?? "").join("\n");
    expect(output).toContain('{"first":"item-a","second":"item-b"}');
    expect(output).toContain('$.first = "item-a" <- #1');
    expect(output).toContain('$.second = "item-b" <- #2');
  });
});
