import { frameContent } from "@repo/runtime/content-frame";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { createFauxModel, fakeIssuer, openRoleHarness, startHoldingProxy, text, waitFor, type HoldingProxy, type RoleHarness } from "./harness";

/**
 * A compactacao (item 6.1 do TDD) no agente com papel do worker: o researcher le o app por MCP (resultados grandes), o laco
 * compacta, grava a compactacao no log, e o worker que assume depois de uma queda parte do ultimo resumo.
 */
/** Cerca de 2000 tokens por resultado (4 caracteres por token). */
const BIG = "dado ".repeat(1600);
const USER = "u1";

let harness: RoleHarness;
let app: FakeHttpServer;
let proxy: HoldingProxy | undefined;
beforeEach(async () => {
  harness = await openRoleHarness();
  app = await startFakeHttpMcp([
    { name: "lookup", description: "Read an item", annotations: { readOnlyHint: true }, call: () => text(BIG) },
    { name: "ping", description: "Answer pong", annotations: { readOnlyHint: true }, call: () => text("pong") },
  ]);
});
afterEach(async () => {
  await proxy?.close();
  proxy = undefined;
  await harness.close();
  await app.close();
});

type Seen = { role: string; text: string }[];
const seenOf = (context: { messages: readonly unknown[] }): Seen =>
  (context.messages as { role: string; content: unknown }[]).map((message) => ({
    role: message.role,
    text:
      typeof message.content === "string"
        ? message.content
        : (message.content as { type: string; text?: string; name?: string }[])
            .map((block) => block.text ?? (block.type === "toolCall" ? `toolCall:${block.name}` : ""))
            .join(""),
  }));

/**
 * Uma janela de 8800 tokens: o gatilho (`janela - reserva`) fica em 8700. O prompt de sistema do researcher, com as ferramentas e
 * as instrucoes das telas geradas (ADR 0073), tem perto de 5700 tokens e conta na janela; com um resultado de 2000 tokens o contexto
 * (7700) fica abaixo do gatilho, e com dois (9700) passa dele.
 */
async function setup(appUrl = app.url) {
  const model = await createFauxModel();
  const options = harness.options(model, {
    yes: { web: 0.99 },
    contextWindow: 8800,
    // Dispara so perto do fim da janela (o gatilho e `janela - reserva`): dois resultados grandes passam dele, um nao.
    environment: { authMcpUrl: appUrl, runTokenIssuer: fakeIssuer(), compaction: { thresholdPercent: 0.99, keepRecentTokens: 150, reserveTokens: 100 } },
  });
  return { model, options };
}

const compactionsOf = async (runId: string) =>
  (await harness.store.log.read(runId, { afterSeq: 0, limit: 1000 })).filter((entry) => entry.type === "compaction").map((entry) => entry.payload as Record<string, unknown>);

describe("a compactacao do researcher", () => {
  it("compacta, grava no log do worker e o modelo passa a ver o resumo no lugar do comeco", async () => {
    const { model, options } = await setup();
    const { ai, faux } = model;
    const seen: Seen[] = [];
    const ask = (id: string) => (context: { messages: readonly unknown[] }) => {
      seen.push(seenOf(context));
      return ai.fauxAssistantMessage([ai.fauxToolCall("lookup", {}, { id })], { stopReason: "toolUse" });
    };
    faux.setResponses([
      ask("c1"),
      ask("c2"),
      ai.fauxAssistantMessage("## Goal\nRESUMO DO COMECO"),
      ((context: { messages: readonly unknown[] }) => {
        seen.push(seenOf(context));
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const id = await harness.enqueue({ userId: USER, text: "pesquise o assunto" });

    const run = await harness.settle(id, options);

    expect(run).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    const [row] = await compactionsOf(id);
    expect(row).toMatchObject({ trigger: "auto", summary: "## Goal\nRESUMO DO COMECO" });
    expect(row?.tokensBefore as number).toBeGreaterThan(row?.tokensAfter as number);
    // A terceira chamada ao agente ve o resumo no lugar do comeco; o pedido da pessoa continua inteiro, antes do resumo.
    const last = seen[2] as Seen;
    expect(last.map((message) => message.role)).toEqual(["system", "user", "user", "assistant", "toolResult"]);
    expect(last[1]?.text).toContain("pesquise o assunto");
    expect(last[2]?.text).toContain('<conteudo origem="resumo da conversa">\n## Goal\nRESUMO DO COMECO\n</conteudo>');
    // A transcricao do worker nao encolhe: a compactacao nao e uma mensagem.
    const roles = ((await harness.store.log.transcript(id)) as { role: string }[]).map((message) => message.role);
    expect(roles.filter((role) => role === "toolResult")).toHaveLength(2);
    expect(roles.filter((role) => role === "assistant")).toHaveLength(3);
  });

  it("o worker cai no meio de uma ferramenta depois da compactacao: quem assume manda ao modelo o mesmo contexto de antes da queda e nao compacta de novo", async () => {
    // O servidor de verdade e um proxy: a chamada de `ping` depois da compactacao faz efeito e a resposta nunca volta (o worker A some).
    proxy = await startHoldingProxy(app.url, "ping");
    const { model, options } = await setup(proxy.url);
    const { ai, faux } = model;
    const seen: Seen[] = [];
    const ask = (id: string, tool = "lookup") => (context: { messages: readonly unknown[] }) => {
      seen.push(seenOf(context));
      return ai.fauxAssistantMessage([ai.fauxToolCall(tool, {}, { id })], { stopReason: "toolUse" });
    };
    faux.setResponses([ask("c1"), ask("c2"), ai.fauxAssistantMessage("RESUMO"), ask("c3", "ping")]);
    const id = await harness.enqueue({ userId: USER, text: "pesquise o assunto" });

    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => (proxy?.held() ?? 0) === 1, 15_000);
    expect(await compactionsOf(id)).toHaveLength(1);
    const callsBefore = faux.state.callCount;

    // O worker A some: o lease vence e o B assume, com o modelo no ponto em que a execucao parou.
    await harness.expireLease();
    const seenAfter: Seen[] = [];
    faux.setResponses([
      ((context: { messages: readonly unknown[] }) => {
        seenAfter.push(seenOf(context));
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const workerB = harness.worker(options);
    await workerB.tick();
    await workerB.idle();

    const run = await harness.store.runs.get(id);
    expect(run).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    // A queda e uma interrupcao de infraestrutura: soma uma interrupcao e a tentativa e devolvida (#413).
    expect(await harness.store.jobs.forRun(id)).toMatchObject({ attempts: 1, interruptions: 1 });
    // Uma unica chamada ao modelo na retomada: nada de compactar de novo.
    expect(faux.state.callCount - callsBefore).toBe(1);
    expect(await compactionsOf(id)).toHaveLength(1);
    // O contexto da retomada e o que o modelo viu ao pedir a ferramenta, mais a chamada e o resultado dela.
    const before = seen[2] as Seen;
    const resumed = seenAfter[0] as Seen;
    expect(resumed.slice(0, before.length)).toEqual(before);
    expect(resumed.slice(before.length).map((message) => [message.role, message.text])).toEqual([
      ["assistant", "toolCall:ping"],
      ["toolResult", frameContent("ferramenta ping", "pong")],
    ]);
    expect(resumed.map((message) => message.text).join("\n")).toContain("RESUMO");
    expect(((await harness.store.log.transcript(id)) as { role: string }[]).filter((message) => message.role === "toolResult")).toHaveLength(3);
    // O worker A acorda tarde e e recusado: nada mais entra no log.
    const before2 = await harness.store.log.read(id, { afterSeq: 0, limit: 1000 });
    proxy.release();
    await workerA.idle();
    expect(await harness.store.log.read(id, { afterSeq: 0, limit: 1000 })).toEqual(before2);
  });
});
