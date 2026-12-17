import { LeaseLostError, RunCancelledError, RunFailedError } from "@repo/agents";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chaosSocket, deferred, type Harness, isAssistant, openHarness, runUntilSettled, text, tool, waitFor } from "./harness";

/**
 * Os casos de `packages/agents/src/run-agent.integration.test.ts` (o laco dentro do worker) pelo caminho remoto: o
 * `RemoteAgentRunner` do worker e o servico do agente de verdade, ligados por um WebSocket de loopback, com o provedor
 * roteirizado do pi. Mesmos cenarios, mesmas garantias de log e de retomada.
 */
let harness: Harness;
beforeEach(async () => {
  harness = await openHarness();
});
afterEach(() => harness.close());

const capabilityOf = (...tools: ReturnType<typeof tool>[]) => harness.service.capabilities.push({ name: "teste", tools });
const eventTypes = async (runId: string) => (await harness.store.log.read(runId)).map((event) => event.type);
const roles = async (runId: string) => ((await harness.store.log.transcript(runId)) as { role: string }[]).map((message) => message.role);

describe("execucao de um agente pelo servico", () => {
  it("roda o ciclo completo e grava o log em ordem, com a mensagem do assistente antes da ferramenta", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const seenByTool: string[][] = [];
    capabilityOf(
      tool("lookup", async (id, params: { text: string }) => {
        // A ferramenta ja encontra a mensagem do assistente (com a chamada dela) gravada.
        seenByTool.push(await eventTypes(run.id));
        return text(`achei ${params.text} (${id})`);
      }),
    );
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "reuniao" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Reuniao encontrada."),
    ]);

    const result = await harness.remote({ runId: run.id, fence, prompt: "ache a reuniao" });

    expect(result).toMatchObject({ text: "Reuniao encontrada.", turns: 2, resumed: false });
    const events = await harness.store.log.read(run.id);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.map((event) => event.type).filter((type) => type !== "text")).toEqual([
      "run.queued",
      "message", // sistema
      "message", // usuario
      "message", // assistente, com a chamada
      "tool.started",
      "tool.finished",
      "message", // resultado da ferramenta
      "message", // assistente, a resposta
    ]);
    // O que o laco garante: a mensagem do assistente esta gravada quando a ferramenta roda.
    expect(seenByTool[0]?.slice(0, 4)).toEqual(["run.queued", "message", "message", "message"]);
    expect(await harness.store.log.transcript(run.id)).toHaveLength(5);
  });

  it("chama onAssistantMessage a cada rodada antes da ferramenta e acumula cache no resultado", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const seenRounds: number[] = [];
    const roundsBeforeTool: number[] = [];
    capabilityOf(
      tool("lookup", async () => {
        roundsBeforeTool.push(seenRounds.length);
        return text("ok");
      }),
    );
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("feito"),
    ]);

    const result = await harness.remote({
      runId: run.id,
      fence,
      prompt: "va",
      sessionId: "sess-cache",
      onAssistantMessage: (_message, round) => {
        seenRounds.push(round);
      },
    });

    expect(seenRounds).toEqual([1, 2]);
    expect(roundsBeforeTool).toEqual([1]);
    expect(result.usage.cacheRead).toBeGreaterThanOrEqual(0);
  });

  it("junta os deltas de texto em poucas linhas, que somadas dao a resposta", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const answer = "palavra ".repeat(200);
    faux.setResponses([ai.fauxAssistantMessage(answer)]);

    await harness.remote({ runId: run.id, fence, prompt: "fale", capabilities: [], deltaFlushChars: 500 });

    const deltas = (await harness.store.log.read(run.id)).filter((event) => event.type === "text");
    expect(deltas.map((event) => (event.payload as { delta: string }).delta).join("")).toBe(answer);
    expect(deltas.length).toBeLessThan(10);
  });

  it("uma resposta com erro do provedor nao entra na transcricao e a execucao falha, podendo repetir", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    faux.setResponses([ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "provedor fora" })]);

    const failure = await harness.remote({ runId: run.id, fence, capabilities: [] }).catch((error: unknown) => error);

    expect(failure).toEqual(new RunFailedError("provedor fora"));
    expect(failure).toMatchObject({ retryable: true });
    expect(await eventTypes(run.id)).toContain("message.discarded");
    // So a transcricao boa: sem prompt de sistema nem ferramentas nao ha mensagem de sistema, so a do usuario.
    expect(await harness.store.log.transcript(run.id)).toHaveLength(1);
  });

  it("o teto de turnos falha a execucao sem nova tentativa", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    capabilityOf(tool("noop", async () => text("ok")));
    faux.setResponses(
      [1, 2, 3].map((n) => ai.fauxAssistantMessage([ai.fauxToolCall("noop", { text: "x" }, { id: `c${n}` })], { stopReason: "toolUse" })),
    );

    await expect(harness.remote({ runId: run.id, fence, prompt: "loop", maxTurns: 2 })).rejects.toMatchObject({
      name: "RunFailedError",
      retryable: false,
    });
  });
});

describe("retomada depois de uma queda, pelo servico", () => {
  it("o worker que assume re-executa a chamada sem resposta com o mesmo toolCallId e termina a execucao", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const calls: string[] = [];
    const hang = deferred();
    // A primeira vez a ferramenta nao volta (o processo caiu no meio); na segunda, responde.
    capabilityOf(
      tool("slow", async (id) => {
        calls.push(id);
        if (calls.length === 1) await hang.promise;
        return text(`feito ${id}`);
      }),
    );
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("slow", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);

    const workerA = harness.remote({ runId: run.id, fence: fenceA, prompt: "va" });
    const lostA = workerA.then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => calls.length === 1);

    // O worker A some: o lease vence, e B assume.
    const { fence: fenceB } = await harness.takeOver();
    faux.setResponses([ai.fauxAssistantMessage("Tudo certo.")]);
    const resultB = await harness.remote({ runId: run.id, fence: fenceB, prompt: "va" });
    await harness.store.jobs.complete(fenceB, { status: "succeeded", result: resultB });

    expect(calls).toEqual(["call-1", "call-1"]);
    expect(resultB).toMatchObject({ text: "Tudo certo.", resumed: true });
    const transcript = (await harness.store.log.transcript(run.id)) as { role: string; toolCallId?: string }[];
    expect(transcript.map((message) => message.role)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
    expect(transcript[3]?.toolCallId).toBe("call-1");
    expect(await eventTypes(run.id)).toContain("run.resumed");

    // O worker A acorda tarde: o que ele tenta gravar e recusado e a execucao dele termina com a perda do lease.
    const before = await harness.store.log.read(run.id);
    hang.resolve();
    expect(await lostA).toBeInstanceOf(LeaseLostError);
    expect(await harness.store.log.read(run.id)).toEqual(before);
    expect(await harness.store.runs.get(run.id)).toMatchObject({ status: "succeeded" });
  });

  it("uma ferramenta marcada replay never nao roda de novo: o modelo recebe o aviso", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    let runs = 0;
    const hang = deferred();
    capabilityOf(
      tool(
        "charge",
        async () => {
          runs += 1;
          await hang.promise;
          return text("cobrado");
        },
        { replay: "never" },
      ),
    );
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("charge", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const workerA = harness.remote({ runId: run.id, fence: fenceA, prompt: "cobre" });
    workerA.catch(() => undefined);
    await waitFor(() => runs === 1);

    const { fence: fenceB } = await harness.takeOver();
    let seen = "";
    faux.setResponses([
      (context: { messages: { content: { text: string }[]; isError: boolean }[] }) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        seen = `${last.isError}:${last.content[0]?.text}`;
        return ai.fauxAssistantMessage("ok");
      },
    ] as never);
    await harness.remote({ runId: run.id, fence: fenceB, prompt: "cobre" });

    expect(runs).toBe(1);
    expect(seen).toMatch(/^true:The call to charge was interrupted by a restart/);
    expect(seen).toContain("may have already taken effect");
    hang.resolve();
  });

  it("uma tentativa que falhou antes de qualquer resposta boa recomeca da mensagem do usuario", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    faux.setResponses([ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "queda de rede" })]);
    await expect(harness.remote({ runId: run.id, fence: fenceA, capabilities: [] })).rejects.toBeInstanceOf(RunFailedError);

    const { fence: fenceB } = await harness.takeOver();
    faux.setResponses([ai.fauxAssistantMessage("oi de volta")]);
    const result = await harness.remote({ runId: run.id, fence: fenceB, capabilities: [] });

    expect(result).toMatchObject({ text: "oi de volta", resumed: true });
    expect(await roles(run.id)).toEqual(["user", "assistant"]);
  });

  it("uma execucao cuja resposta final ja foi gravada termina sem chamar o modelo de novo", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    faux.setResponses([ai.fauxAssistantMessage("pronto")]);
    await harness.remote({ runId: run.id, fence: fenceA, capabilities: [] });
    // A tentativa caiu depois da resposta e antes de fechar o job.
    const { fence: fenceB } = await harness.takeOver();
    const callsBefore = faux.state.callCount;

    const result = await harness.remote({ runId: run.id, fence: fenceB, capabilities: [] });

    expect(result).toMatchObject({ text: "pronto", resumed: true });
    expect(faux.state.callCount).toBe(callsBefore);
  });

  it("o worker que perdeu o lease antes de gravar a resposta nao executa a ferramenta", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const release = deferred();
    let executed = 0;
    capabilityOf(
      tool("side_effect", async () => {
        executed += 1;
        return text("feito");
      }),
    );
    faux.setResponses([
      async () => {
        await release.promise;
        return ai.fauxAssistantMessage([ai.fauxToolCall("side_effect", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" });
      },
    ]);
    const outcomeA = harness.remote({ runId: run.id, fence: fenceA, prompt: "va" }).then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => faux.state.callCount === 1);

    await harness.takeOver();
    release.resolve();

    expect(await outcomeA).toBeInstanceOf(LeaseLostError);
    // Da o tempo de o servico, se fosse errado, rodar a ferramenta.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(executed).toBe(0);
  });
});

describe("cancelamento pelo servico", () => {
  it("o AbortSignal chega a ferramenta em andamento e a execucao termina cancelada, sem gravar mais nada", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const controller = new AbortController();
    let toolSignal: AbortSignal | undefined;
    let started = false;
    capabilityOf(
      tool("waits", async (_id, _params, signal) => {
        toolSignal = signal;
        started = true;
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        return text("interrompida");
      }),
    );
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("waits", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const outcome = harness.remote({ runId: run.id, fence, signal: controller.signal, prompt: "espere" }).then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => started);
    const before = await harness.store.log.read(run.id);

    controller.abort(new RunCancelledError());

    expect(await outcome).toBeInstanceOf(RunCancelledError);
    await waitFor(() => toolSignal?.aborted === true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const types = (await harness.store.log.read(run.id)).slice(before.length).map((event) => event.type);
    expect(types).not.toContain("message");
  });

  it("o cancelamento que chega enquanto a transcricao e lida nao deixa o modelo nem as ferramentas rodarem", async () => {
    const { run, fence } = await harness.startRun();
    const { faux } = harness.service.faux;
    const controller = new AbortController();
    const transcript = harness.store.log.transcript.bind(harness.store.log);
    harness.store.log.transcript = async (runId) => {
      const messages = await transcript(runId);
      controller.abort(new RunCancelledError());
      return messages;
    };

    await expect(harness.remote({ runId: run.id, fence, signal: controller.signal, capabilities: [] })).rejects.toBeInstanceOf(RunCancelledError);
    expect(faux.state.callCount).toBe(0);
  });

  it("um signal ja abortado nem abre a conexao nem chama o modelo", async () => {
    const { run, fence } = await harness.startRun();
    const { faux } = harness.service.faux;
    const controller = new AbortController();
    controller.abort(new RunCancelledError());

    await expect(harness.remote({ runId: run.id, fence, signal: controller.signal, capabilities: [] })).rejects.toBeInstanceOf(RunCancelledError);
    expect(faux.state.callCount).toBe(0);
  });
});

describe("posse do job perdida", () => {
  it("o signal abortado com LeaseLostError manda cancel, e o servico aborta o laco e a ferramenta", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const controller = new AbortController();
    const sent: { type: string; reason?: string }[] = [];
    let toolSignal: AbortSignal | undefined;
    let started = false;
    capabilityOf(
      tool("waits", async (_id, _params, signal) => {
        toolSignal = signal;
        started = true;
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        return text("interrompida");
      }),
    );
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("waits", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const WebSocketImpl = chaosSocket({
      swallowOutgoing: (message) => {
        sent.push(message);
        return false;
      },
    });
    const outcome = harness.remote({ runId: run.id, fence, signal: controller.signal, prompt: "espere" }, { WebSocketImpl }).then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => started);

    controller.abort(new LeaseLostError(fence.jobId));

    expect(await outcome).toBeInstanceOf(LeaseLostError);
    expect(sent.map((message) => message.type)).toEqual(["start", "persisted", "persisted", "persisted", "cancel"]);
    expect(sent.at(-1)).toEqual({ type: "cancel", reason: "lease_lost" });
    await waitFor(() => toolSignal?.aborted === true);
  });

  it("perder a posse na gravacao tambem manda cancel e sobe LeaseLostError, sem ferramenta rodando", async () => {
    const { run, fence: fenceA } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    const sent: string[] = [];
    capabilityOf(tool("lookup", async () => text("ok")));
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    await harness.takeOver();
    const WebSocketImpl = chaosSocket({
      swallowOutgoing: (message) => {
        sent.push(message.type);
        return false;
      },
    });

    await expect(harness.remote({ runId: run.id, fence: fenceA, prompt: "va" }, { WebSocketImpl })).rejects.toBeInstanceOf(LeaseLostError);
    expect(sent).toEqual(["start", "cancel"]);
  });
});

describe("queda do servico: o socket fecha sem end", () => {
  async function newRun() {
    const { run } = await harness.store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
    return run;
  }

  it("antes do persisted: a execucao volta para a fila, a ferramenta nunca rodou e a retomada a roda uma vez", async () => {
    const run = await newRun();
    const { faux, ai } = harness.service.faux;
    const calls: string[] = [];
    capabilityOf(
      tool("lookup", async (id) => {
        calls.push(id);
        return text("ok");
      }),
    );
    const askTool = () => ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" });
    faux.setResponses([askTool(), askTool(), ai.fauxAssistantMessage("Pronto.")]);
    // O worker nunca chega a ler a mensagem do assistente: o socket cai antes de ele a gravar.
    const crash = chaosSocket({ dropIncoming: isAssistant });
    const handler = harness.handler({ socket: (attempt) => (attempt === 1 ? crash : undefined) });

    const done = await runUntilSettled(harness.store, handler, run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "Pronto.", resumed: true } });
    expect(calls).toEqual(["call-1"]);
    expect((await harness.store.jobs.forRun(run.id))?.attempts).toBe(2);
    expect(await eventTypes(run.id)).toContain("run.retry");
    expect(await roles(run.id)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
  });

  it("depois do persisted da mensagem do assistente, com a ferramenta em andamento: a retomada a roda de novo com o mesmo toolCallId", async () => {
    const run = await newRun();
    const { faux, ai } = harness.service.faux;
    const calls: string[] = [];
    capabilityOf(
      tool("slow", async (id, _params, signal) => {
        calls.push(id);
        if (calls.length === 1) {
          // A mensagem do assistente ja esta gravada (o servico esperou o persisted); o servico cai com a ferramenta no meio.
          harness.service.service.dropConnections();
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        }
        return text(`feito ${id}`);
      }),
    );
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("slow", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Pronto."),
    ]);

    const done = await runUntilSettled(harness.store, harness.handler(), run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "Pronto.", resumed: true } });
    expect(calls).toEqual(["call-1", "call-1"]);
    expect(await eventTypes(run.id)).toEqual(expect.arrayContaining(["run.retry", "run.resumed"]));
    expect(await roles(run.id)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
  });

  it("depois do persisted do resultado da ferramenta: a retomada nao repete a ferramenta ja respondida", async () => {
    const run = await newRun();
    const { faux, ai } = harness.service.faux;
    const calls: string[] = [];
    capabilityOf(
      tool("lookup", async (id) => {
        calls.push(id);
        return text("ok");
      }),
    );
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
      // O servico cai quando vai chamar o modelo de novo, com o resultado da ferramenta ja gravado pelo worker.
      async () => {
        await waitFor(() => harness.store.log.transcript(run.id).then((messages) => messages.length === 4) as never);
        harness.service.service.dropConnections();
        await new Promise((resolve) => setTimeout(resolve, 200));
        return ai.fauxAssistantMessage("resposta perdida");
      },
      ai.fauxAssistantMessage("Pronto."),
    ]);

    const done = await runUntilSettled(harness.store, harness.handler(), run.id);

    expect(done).toMatchObject({ status: "succeeded", result: { text: "Pronto.", resumed: true } });
    expect(calls).toEqual(["call-1"]);
    expect(await roles(run.id)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
  });

  it("o servico fora do ar: a execucao volta para a fila com nova tentativa, sem virar erro do modelo", async () => {
    const { run, fence } = await harness.startRun();

    const failure = await harness.remote({ runId: run.id, fence, capabilities: [] }, { url: "http://127.0.0.1:9" }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ retryable: true });
    expect((failure as Error).message).toMatch(/closed before the run ended/);
  });

  it("o token errado e recusado pelo servico: a execucao falha dizendo o 401", async () => {
    const { run, fence } = await harness.startRun();

    const failure = await harness.remote({ runId: run.id, fence, capabilities: [] }, { token: "x".repeat(32) }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect((failure as Error).message).toMatch(/401/);
  });
});

describe("o persisted", () => {
  it("sem o persisted em 30 s (aqui 300 ms), a execucao falha com nova tentativa e a ferramenta nunca roda", async () => {
    await harness.close();
    harness = await openHarness({ persistedTimeoutMs: 300 });
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    let executed = 0;
    capabilityOf(
      tool("lookup", async () => {
        executed += 1;
        return text("ok");
      }),
    );
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const WebSocketImpl = chaosSocket({ swallowOutgoing: (message) => message.type === "persisted" });

    const failure = await harness.remote({ runId: run.id, fence, prompt: "va" }, { WebSocketImpl }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ retryable: true });
    expect((failure as Error).message).toMatch(/did not confirm that message \d+ was persisted within 300 ms/);
    expect(executed).toBe(0);
  });
});

describe("awaiting_user pelo servico", () => {
  it("o ask_user para o laco, o worker guarda a pergunta e ela e a ultima fala do agente", async () => {
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("ask_user", { question: "Em qual projeto?" }, { id: "ask-1" })], { stopReason: "toolUse" }),
    ]);
    const asked: { question: string; toolCallId: string }[] = [];

    const result = await harness.remote({
      runId: run.id,
      fence,
      prompt: "crie a tarefa",
      capabilities: ["ask-user"],
      onAwaitingUser: async (question, toolCallId) => {
        asked.push({ question, toolCallId });
        await harness.store.runs.setMeta(run.id, { askUser: { question, toolCallId } }, { userId: "u1" });
      },
      finalAnswer: async () => ((await harness.store.runs.get(run.id))?.meta.askUser as { question: string } | undefined)?.question,
    });

    expect(asked).toEqual([{ question: "Em qual projeto?", toolCallId: "ask-1" }]);
    expect(result.text).toBe("Em qual projeto?");
    expect(faux.state.callCount).toBe(1);
    // A pergunta e a ultima mensagem da transcricao, depois do resultado da ferramenta.
    expect(await roles(run.id)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
    const transcript = (await harness.store.log.transcript(run.id)) as { content: { text?: string }[] }[];
    expect(transcript.at(-1)?.content[0]?.text).toBe("Em qual projeto?");
  });
});
