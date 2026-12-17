import type { Usage } from "@repo/agents";
import { afterEach, describe, expect, it } from "vitest";
import { chaosSocket, type Harness, openHarness, runUntilSettled, text, tool } from "./harness";

/**
 * A compactacao (item 6.1 do TDD) pelo caminho remoto: o servico compacta, manda `compaction` e espera o `persisted`; o worker
 * grava no log e a retomada parte do ultimo resumo. Os mesmos cenarios de `packages/agents/src/compaction.integration.test.ts`.
 */
let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

/** Uma janela de 2000 tokens: dispara a 1600, guarda 150 recentes e reserva 100. */
async function openSmall(extra: Parameters<typeof openHarness>[0] = {}): Promise<Harness> {
  const holder: { harness?: Harness } = {};
  holder.harness = await openHarness({
    ...extra,
    compaction: { keepRecentTokens: 150, reserveTokens: 100 },
    resolveModel: async (choice) => {
      const { model, streamFn } = (holder.harness as Harness).service.faux;
      return { model: { ...model, contextWindow: 2000 }, streamFn, effort: choice.effort } as never;
    },
  });
  harness = holder.harness;
  return holder.harness;
}

const BIG = "dado ".repeat(720);
const OVERFLOW = "prompt is too long: 213462 tokens > 200000 maximum";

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

/** Enfileira sem pegar o job: o `AgentWorker` de `runUntilSettled` o pega. */
async function newRun(h: Harness) {
  const { run } = await h.store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
  return run;
}
const compactions = async (h: Harness, runId: string) =>
  (await h.store.log.read(runId)).filter((event) => event.type === "compaction").map((event) => event.payload as Record<string, unknown>);

describe("compactacao pelo servico", () => {
  it("compacta, grava no log do worker e o modelo passa a ver o resumo no lugar do comeco", async () => {
    const h = await openSmall();
    const { run, fence } = await h.startRun();
    const { faux, ai } = h.service.faux;
    h.service.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text(BIG))] });
    const seen: Seen[] = [];
    const afterCompaction: boolean[] = [];
    const compactionUsage: Usage[] = [];
    const ask = (id: string) => (context: { messages: readonly unknown[] }) => {
      seen.push(seenOf(context));
      return ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: id }, { id })], { stopReason: "toolUse" });
    };
    faux.setResponses([
      ask("c1"),
      ask("c2"),
      ai.fauxAssistantMessage("## Goal\nRESUMO DO COMECO"),
      (context) => {
        seen.push(seenOf(context));
        return ai.fauxAssistantMessage("pronto");
      },
    ]);

    const result = await h.remote({
      runId: run.id,
      fence,
      prompt: "pesquise o assunto",
      onAssistantMessage: (_message, _round, info) => {
        afterCompaction.push(info?.afterCompaction === true);
      },
      onCompactionUsage: (usage) => {
        compactionUsage.push(usage);
      },
    });

    expect(result.text).toBe("pronto");
    expect(seen[2]?.map((message) => message.role)).toEqual(["system", "user", "assistant", "toolResult"]);
    expect(seen[2]?.[1]?.text).toContain("RESUMO DO COMECO");
    expect(seen[2]?.[1]?.text).not.toContain("pesquise o assunto");
    const [row] = await compactions(h, run.id);
    expect(row).toMatchObject({ seq: 6, firstKeptSeq: 4, trigger: "auto", summary: "## Goal\nRESUMO DO COMECO" });
    expect(row?.tokensBefore as number).toBeGreaterThan(row?.tokensAfter as number);
    // A transcricao do worker nao encolhe: a compactacao nao e uma mensagem.
    expect(await h.store.log.transcript(run.id)).toHaveLength(7);
    // Os tres turnos do agente, e so o ultimo vem depois da compactacao.
    expect(afterCompaction).toEqual([false, false, true]);
    expect(compactionUsage).toHaveLength(1);
    expect(compactionUsage[0]?.input).toBeGreaterThan(0);
  });

  it("o servico cai depois do persisted da compactacao: a retomada manda ao modelo o mesmo contexto de antes da queda", async () => {
    const h = await openSmall();
    const run = await newRun(h);
    const { faux, ai } = h.service.faux;
    h.service.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text(BIG))] });
    const seen: Seen[] = [];
    const ask = (id: string) => (context: { messages: readonly unknown[] }) => {
      seen.push(seenOf(context));
      return ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: id }, { id })], { stopReason: "toolUse" });
    };
    faux.setResponses([
      ask("c1"),
      ask("c2"),
      ai.fauxAssistantMessage("RESUMO"),
      // A chamada que vem logo depois da compactacao gravada: o servico cai aqui.
      (context) => {
        seen.push(seenOf(context));
        h.service.service.dropConnections();
        return ai.fauxAssistantMessage("perdida");
      },
      (context) => {
        seen.push(seenOf(context));
        return ai.fauxAssistantMessage("pronto");
      },
    ]);

    const done = await runUntilSettled(h.store, h.handler(), run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "pronto", resumed: true } });
    expect((await h.store.jobs.forRun(run.id))?.attempts).toBe(2);
    // O resumo nao entra em `seen`: as chamadas sao as duas primeiras, a que caiu e a da retomada.
    expect(seen).toHaveLength(4);
    expect(seen[3]).toEqual(seen[2]);
    expect(seen[3]?.[1]?.text).toContain("RESUMO");
    expect(await compactions(h, run.id)).toHaveLength(1);
  });

  it("o worker cai antes do persisted da compactacao: a retomada compacta de novo e a execucao termina", async () => {
    const h = await openSmall();
    const run = await newRun(h);
    const { faux, ai } = h.service.faux;
    h.service.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text(BIG))] });
    const ask = (id: string) => ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: id }, { id })], { stopReason: "toolUse" });
    const seen: Seen[] = [];
    faux.setResponses([
      ask("c1"),
      ask("c2"),
      ai.fauxAssistantMessage("PRIMEIRO RESUMO"),
      ai.fauxAssistantMessage("SEGUNDO RESUMO"),
      (context) => {
        seen.push(seenOf(context));
        return ai.fauxAssistantMessage("pronto");
      },
    ]);
    // O worker nunca le a compactacao: o socket cai antes de ele a gravar.
    const crash = chaosSocket({ dropIncoming: (message) => message.type === "compaction" });

    const done = await runUntilSettled(h.store, h.handler({ socket: (attempt) => (attempt === 1 ? crash : undefined) }), run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "pronto", resumed: true } });
    const rows = await compactions(h, run.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.summary).toBe("SEGUNDO RESUMO");
    expect(seen[0]?.[1]?.text).toContain("SEGUNDO RESUMO");
  });
});

describe("o persisted da compactacao", () => {
  it("nao vale como o persisted da mensagem de mesmo numero: a ferramenta dela so roda depois da gravacao dela", async () => {
    const h = await openSmall({ persistedTimeoutMs: 300 });
    const { run, fence } = await h.startRun();
    const { faux, ai } = h.service.faux;
    const ran: string[] = [];
    h.service.capabilities.push({
      name: "teste",
      tools: [
        tool("lookup", async (id) => {
          ran.push(id);
          return text(BIG);
        }),
      ],
    });
    const ask = (id: string) => ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: id }, { id })], { stopReason: "toolUse" });
    // A compactacao e feita com `seq` 6; a mensagem seguinte, a chamada `c3`, tambem e a 6.
    faux.setResponses([ask("c1"), ask("c2"), ai.fauxAssistantMessage("RESUMO"), ask("c3"), ai.fauxAssistantMessage("pronto")]);
    const WebSocketImpl = chaosSocket({ swallowOutgoing: (message) => message.type === "persisted" && message.seq === 6 && message.target !== "compaction" });

    const failure = await h.remote({ runId: run.id, fence, prompt: "pesquise" }, { WebSocketImpl }).catch((error: unknown) => error);

    expect((failure as Error).message).toMatch(/did not confirm that message 6 was persisted/);
    expect(ran).toEqual(["c1", "c2"]);
    expect(await compactions(h, run.id)).toHaveLength(1);
  });
});

describe("estouro de contexto do provedor, pelo servico", () => {
  it("compacta com trigger overflow e repete a chamada uma vez", async () => {
    const h = await openSmall();
    const { run, fence } = await h.startRun();
    const { faux, ai } = h.service.faux;
    h.service.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text(BIG))] });
    const seen: Seen[] = [];
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: OVERFLOW }),
      ai.fauxAssistantMessage("RESUMO DO ESTOURO"),
      (context) => {
        seen.push(seenOf(context));
        return ai.fauxAssistantMessage("segui em frente");
      },
    ]);

    const result = await h.remote({ runId: run.id, fence, prompt: "pesquise" });

    expect(result.text).toBe("segui em frente");
    expect(seen[0]?.[1]?.text).toContain("RESUMO DO ESTOURO");
    expect((await compactions(h, run.id)).map((row) => row.trigger)).toEqual(["overflow"]);
    expect((await h.store.log.read(run.id)).map((event) => event.type)).not.toContain("message.discarded");
    const roles = ((await h.store.log.transcript(run.id)) as { role: string }[]).map((message) => message.role);
    expect(roles).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
  });

  it("um segundo estouro seguido falha a execucao com o erro do provedor", async () => {
    const h = await openSmall();
    const { run, fence } = await h.startRun();
    const { faux, ai } = h.service.faux;
    h.service.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text(BIG))] });
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: OVERFLOW }),
      ai.fauxAssistantMessage("RESUMO"),
      ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: OVERFLOW }),
    ]);

    await expect(h.remote({ runId: run.id, fence, prompt: "pesquise" })).rejects.toThrow(OVERFLOW);
    expect(await compactions(h, run.id)).toHaveLength(1);
  });
});
