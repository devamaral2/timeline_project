import { describe, expect, it } from "vitest";
import { z } from "zod";
import { completeStructured, StructuredCompletionError } from "./complete-structured";
import { CONTENT_RULE } from "@repo/runtime/content-frame";
import { RunCancelledError } from "./errors";
import type { Model, Api } from "./pi";
import { createFauxModel, systemSeenBy } from "./testing/faux";

const Answer = z.object({ destination: z.string(), confidence: z.number().min(0).max(1) });
const FAST = { enabled: true, maxRetries: 2, baseDelayMs: 1 };

async function setup(options: { tokensPerSecond?: number } = {}) {
  const faux = await createFauxModel(options);
  const resolved = { model: faux.model as Model<Api>, streamFn: faux.streamFn };
  return { ...faux, resolved, fauxAssistantMessage: faux.ai.fauxAssistantMessage, fauxToolCall: faux.ai.fauxToolCall };
}

const user = (content: string) => ({ role: "user" as const, content });

describe("completeStructured", () => {
  it("o prompt de quem chama leva a regra do conteudo de fora", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    const seen: string[] = [];
    faux.setResponses([
      (context) => {
        seen.push(systemSeenBy(context).text);
        return ai.fauxAssistantMessage('{"destination":"agenda"}');
      },
    ]);

    await completeStructured({ model: { model, streamFn }, system: "Classifique.", messages: [{ role: "user", content: "oi" }], schema: z.object({ destination: z.string() }) });

    expect(seen[0]?.startsWith(`Classifique.\n\n${CONTENT_RULE}\n\n# Formato da resposta`)).toBe(true);
  });

  it("entrega o modelo uma ferramenta so, com o schema do zod, e devolve os argumentos da chamada ja validados", async () => {
    const { faux, resolved, ai } = await setup();
    const seen: { tools: string[]; text: string; roles: string[] }[] = [];
    faux.setResponses([
      (context) => {
        seen.push({ ...systemSeenBy(context), roles: context.messages.map((message) => message.role) });
        return ai.fauxAssistantMessage([ai.fauxToolCall("respond", { destination: "agenda", confidence: 0.9 })], { stopReason: "toolUse" });
      },
    ]);

    const result = await completeStructured({
      model: resolved,
      system: "Classifique o pedido.",
      messages: [user("marque dentista amanha")],
      schema: Answer,
    });

    expect(result.value).toEqual({ destination: "agenda", confidence: 0.9 });
    expect(result.attempts).toBe(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.tools).toEqual(["respond"]);
    expect(seen[0]?.text).toContain("Classifique o pedido.");
    expect(seen[0]?.text).toContain('"respond"');
    expect(seen[0]?.roles).toEqual(["system", "user"]);
  });

  it("o nome da ferramenta vem de quem chama, e o schema vira o JSON Schema dos parametros dela", async () => {
    const { faux, resolved, ai } = await setup();
    let parameters: unknown;
    faux.setResponses([
      (context) => {
        const system = context.messages.find((message) => message.role === "system") as { toolsAdded?: { name: string; parameters: unknown }[] };
        parameters = system.toolsAdded?.[0]?.parameters;
        return ai.fauxAssistantMessage([ai.fauxToolCall("classificar", { destination: "a", confidence: 1 })], { stopReason: "toolUse" });
      },
    ]);

    await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, toolName: "classificar" });

    expect(parameters).toMatchObject({
      type: "object",
      properties: { destination: { type: "string" }, confidence: { type: "number" } },
      required: ["destination", "confidence"],
    });
    expect(parameters).not.toHaveProperty("$schema");
  });

  it("aceita o JSON em texto, mesmo cercado de crases, quando o modelo nao chama a ferramenta", async () => {
    const { faux, resolved, ai } = await setup();
    faux.setResponses([ai.fauxAssistantMessage('Aqui esta:\n```json\n{"destination":"notas","confidence":0.5}\n```')]);

    const result = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer });

    expect(result.value).toEqual({ destination: "notas", confidence: 0.5 });
  });

  it("argumentos que o schema recusa voltam ao modelo como erro da ferramenta, e a segunda tentativa vale", async () => {
    const { faux, resolved, ai } = await setup();
    const transcripts: { role: string; text: string; isError?: boolean }[][] = [];
    const record = (context: { messages: readonly unknown[] }) =>
      transcripts.push(
        (context.messages as { role: string; content: unknown; isError?: boolean }[])
          .filter((message) => message.role === "toolResult")
          .map((message) => ({
            role: message.role,
            isError: message.isError,
            text: (message.content as { text: string }[]).map((part) => part.text).join(""),
          })),
      );
    faux.setResponses([
      (context) => {
        record(context);
        return ai.fauxAssistantMessage([ai.fauxToolCall("respond", { destination: "agenda", confidence: 7 }, { id: "c1" })], { stopReason: "toolUse" });
      },
      (context) => {
        record(context);
        return ai.fauxAssistantMessage([ai.fauxToolCall("respond", { destination: "agenda", confidence: 0.7 }, { id: "c2" })], { stopReason: "toolUse" });
      },
    ]);

    const result = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer });

    expect(result.value).toEqual({ destination: "agenda", confidence: 0.7 });
    expect(result.attempts).toBe(2);
    expect(transcripts[0]).toEqual([]);
    expect(transcripts[1]).toHaveLength(1);
    expect(transcripts[1]?.[0]?.isError).toBe(true);
    expect(transcripts[1]?.[0]?.text).toContain("confidence");
  });

  it("um JSON que nao fecha em texto tambem e tentado de novo, com um pedido de correcao", async () => {
    const { faux, resolved, ai } = await setup();
    const lastRoles: string[] = [];
    faux.setResponses([
      ai.fauxAssistantMessage('{"destination": "agenda", "confid'),
      (context) => {
        lastRoles.push(...context.messages.map((message) => message.role));
        return ai.fauxAssistantMessage('{"destination":"agenda","confidence":1}');
      },
    ]);

    const result = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer });

    expect(result.value).toEqual({ destination: "agenda", confidence: 1 });
    expect(lastRoles).toEqual(["system", "user", "assistant", "user"]);
  });

  it("esgotadas as tentativas, falha como invalida e leva o que as chamadas gastaram", async () => {
    const { faux, resolved, ai } = await setup();
    faux.setResponses([ai.fauxAssistantMessage("nao sei"), ai.fauxAssistantMessage("ainda nao")]);

    const failure = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer }).catch((error) => error);

    expect(failure).toBeInstanceOf(StructuredCompletionError);
    expect(failure.code).toBe("invalid");
    expect(failure.retryable).toBe(false);
    expect(failure.usage.input + failure.usage.output).toBeGreaterThan(0);
    expect(faux.state.callCount).toBe(2);
  });

  it("estouro de contexto falha na hora, sem nova tentativa", async () => {
    const { faux, resolved, ai } = await setup();
    faux.setResponses([
      ai.fauxAssistantMessage([], { stopReason: "error", errorMessage: "prompt is too long: 250000 tokens > 200000 maximum" }),
      ai.fauxAssistantMessage('{"destination":"a","confidence":1}'),
    ]);

    const failure = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, retry: FAST }).catch((error) => error);

    expect(failure).toBeInstanceOf(StructuredCompletionError);
    expect(failure.code).toBe("overflow");
    expect(failure.retryable).toBe(false);
    expect(faux.state.callCount).toBe(1);
  });

  it("erro transitorio do provedor e tentado de novo com espera; o erro definitivo nao", async () => {
    const { faux, resolved, ai } = await setup();
    faux.setResponses([
      ai.fauxAssistantMessage([], { stopReason: "error", errorMessage: "503 Service Unavailable" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("respond", { destination: "a", confidence: 1 })], { stopReason: "toolUse" }),
    ]);

    const result = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, retry: FAST });
    expect(result.value).toEqual({ destination: "a", confidence: 1 });
    expect(faux.state.callCount).toBe(2);

    faux.setResponses([
      ai.fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 invalid api key" }),
      ai.fauxAssistantMessage('{"destination":"a","confidence":1}'),
    ]);
    const before = faux.state.callCount;
    const failure = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, retry: FAST }).catch((error) => error);
    expect(failure.code).toBe("provider");
    expect(failure.message).toContain("401");
    expect(faux.state.callCount - before).toBe(1);
  });

  it("o custo vem do calculateCost com a tarifa do modelo, somando as tentativas", async () => {
    const { faux, resolved, ai } = await setup();
    // US$ 2 por milhao de tokens de entrada e US$ 10 por milhao de saida.
    const priced = { ...resolved, model: { ...resolved.model, cost: { input: 2, output: 10, cacheRead: 0, cacheWrite: 0 } } };
    faux.setResponses([ai.fauxAssistantMessage("sem json"), ai.fauxAssistantMessage('{"destination":"a","confidence":1}')]);

    const result = await completeStructured({ model: priced, system: "x", messages: [user("y")], schema: Answer });

    const { input, output, cacheRead, cacheWrite } = result.usage;
    expect(input + cacheRead + cacheWrite).toBeGreaterThan(0);
    expect(output).toBeGreaterThan(0);
    expect(result.usage.costUsd).toBeGreaterThan(0);
    expect(result.usage.costUsd).toBeCloseTo((input * 2 + output * 10) / 1_000_000, 10);
  });

  it("o esforco do seletor vira o nivel de raciocinio do pi, o efetivo neste modelo; sem esforco ou em none o raciocinio fica desligado", async () => {
    const { ai } = await setup();
    const levels: unknown[] = [];
    const everything = { low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" };
    // Um modelo roteirizado que se apresenta como `provider` e aceita so os niveis do mapa.
    const ask = async (provider: string, map: Record<string, string | null>, effort?: "none" | "medium" | "high" | "xhigh" | "max") => {
      const faux = ai.fauxProvider({ provider });
      const models = ai.createModels();
      models.setProvider(faux.provider);
      faux.setResponses([
        (_context, options) => {
          levels.push(options?.reasoning);
          return ai.fauxAssistantMessage('{"destination":"a","confidence":1}');
        },
      ]);
      const model = { ...faux.getModel(), reasoning: true, thinkingLevelMap: map } as unknown as Model<Api>;
      await completeStructured({
        model: { model, streamFn: models.streamSimple.bind(models) },
        system: "x",
        messages: [user("y")],
        schema: Answer,
        ...(effort ? { effort } : {}),
      });
    };

    await ask("anthropic", everything, "high");
    await ask("anthropic", everything, "max");
    await ask("openrouter", everything, "max");
    await ask("openrouter", everything, "xhigh");
    await ask("openai", { ...everything, xhigh: null, max: null }, "max");
    // Sem `medium` no modelo, desce para o `low`, nao sobe para o `high`.
    await ask("openai", { ...everything, medium: null }, "medium");
    await ask("anthropic", everything, "none");
    await ask("anthropic", everything);

    expect(levels).toEqual(["high", "max", "max", "xhigh", "high", "low", undefined, undefined]);
  });

  it("um sinal ja abortado nem chama o modelo; abortar no meio da chamada cancela a execucao", async () => {
    const { faux, resolved, ai } = await setup({ tokensPerSecond: 20 });
    faux.setResponses([ai.fauxAssistantMessage("x".repeat(4000))]);
    const stopped = new AbortController();
    stopped.abort();
    await expect(
      completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, signal: stopped.signal }),
    ).rejects.toBeInstanceOf(RunCancelledError);
    expect(faux.state.callCount).toBe(0);

    const controller = new AbortController();
    const pending = completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, signal: controller.signal });
    setTimeout(() => controller.abort(), 30);
    await expect(pending).rejects.toBeInstanceOf(RunCancelledError);
  });

  it("estourar o orcamento de tempo falha como timeout, que vale uma nova tentativa de quem chama", async () => {
    const { faux, resolved, ai } = await setup({ tokensPerSecond: 20 });
    faux.setResponses([ai.fauxAssistantMessage("x".repeat(4000))]);

    const failure = await completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: Answer, timeoutMs: 30 }).catch((error) => error);

    expect(failure).toBeInstanceOf(StructuredCompletionError);
    expect(failure.code).toBe("timeout");
    expect(failure.retryable).toBe(true);
  });

  it("um schema que nao e um objeto nao serve de parametro de ferramenta", async () => {
    const { resolved } = await setup();
    await expect(completeStructured({ model: resolved, system: "x", messages: [user("y")], schema: z.array(z.string()) })).rejects.toThrow(/object/);
  });
});
