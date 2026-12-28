import { describe, expect, it } from "vitest";
import { assembleAgent } from "../assemble-agent";
import type { AgentCapability } from "../capability";
import { frameContent } from "@repo/runtime/content-frame";
import type { AnyAgentTool } from "../pi";
import { createFauxModel, systemSeenBy } from "../testing/faux";
import { createSubAgentCapability, type SubAgentOptions } from "./sub-agent";

const tool = (name: string, execute?: AnyAgentTool["execute"]): AnyAgentTool => ({
  name,
  label: name,
  description: name,
  parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  execute: execute ?? (async () => ({ content: [{ type: "text", text: "ok" }], details: null })),
});
const capability = (name: string, instruction: string, ...tools: AnyAgentTool[]): AgentCapability => ({
  name,
  instruction,
  tools,
});

const agenda = capability("agenda", "Agenda instruction.", tool("list_agenda"));
const web = capability("web-access", "Web instruction.", tool("web_read"));
const secrets = capability("secrets", "Secrets instruction.", tool("read_secret"));

async function setup(options: Partial<SubAgentOptions> = {}) {
  const faux = await createFauxModel();
  const sub = createSubAgentCapability({
    resolve: () => ({ model: faux.model, streamFn: faux.streamFn }),
    capabilities: [agenda, web, secrets],
    allow: ["agenda", "web-access"],
    ...options,
  });
  return { ...faux, sub };
}

const delegateCall = (ai: Awaited<ReturnType<typeof createFauxModel>>["ai"], args: Record<string, string | string[]>, id = "call-sub") =>
  ai.fauxAssistantMessage([ai.fauxToolCall("run_sub_agent", args, { id })], { stopReason: "toolUse" });

describe("sub-agent", () => {
  it("o sub-agente so enxerga o subconjunto explicito de capabilities, e devolve ao pai so o texto final", async () => {
    const { faux, model, streamFn, ai, sub } = await setup();
    const childSaw: ReturnType<typeof systemSeenBy>[] = [];
    faux.setResponses([
      delegateCall(ai, { task: "ache a reuniao" }),
      (context) => {
        childSaw.push(systemSeenBy(context));
        return ai.fauxAssistantMessage("Reuniao as 10h.");
      },
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[] };
        return ai.fauxAssistantMessage(`O sub-agente disse: ${last.content[0]?.text}`);
      },
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub, agenda, web, secrets] });

    await agent.prompt("delegue");

    expect(childSaw).toHaveLength(1);
    // A capability `secrets` esta no pool, mas nao no subconjunto permitido: nao existe para o filho.
    expect(childSaw[0]?.tools).toEqual(["list_agenda", "web_read"]);
    expect(childSaw[0]?.text).not.toContain("Secrets");
    const final = agent.state.messages.at(-1) as { content: { text: string }[] };
    expect(final.content[0]?.text).toBe(`O sub-agente disse: ${frameContent("ferramenta run_sub_agent", "Reuniao as 10h.")}`);
  });

  it("o pai pode pedir um subconjunto menor, mas nao mais do que o permitido", async () => {
    const { faux, model, streamFn, ai, sub } = await setup();
    const childSaw: string[][] = [];
    const parentSaw: string[] = [];
    faux.setResponses([
      delegateCall(ai, { task: "x", capabilities: ["agenda"] }, "call-1"),
      (context) => {
        childSaw.push(systemSeenBy(context).tools);
        return ai.fauxAssistantMessage("feito");
      },
      delegateCall(ai, { task: "y", capabilities: ["secrets"] }, "call-2"),
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        parentSaw.push(`${last.isError}:${last.content[0]?.text}`);
        return ai.fauxAssistantMessage("fim");
      },
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });

    await agent.prompt("delegue");

    expect(childSaw).toEqual([["list_agenda"]]);
    expect(parentSaw[0]).toBe(`true:${frameContent("ferramenta run_sub_agent", "Capabilities not allowed for the sub-agent: secrets")}`);
  });

  it("o filho que para vazio por falta de espaco e um erro para o pai, e nao uma resposta em branco", async () => {
    const { faux, model, streamFn, ai, sub } = await setup();
    const parentSaw: { isError: boolean; text?: string }[] = [];
    faux.setResponses([
      delegateCall(ai, { task: "x" }),
      ai.fauxAssistantMessage([], { stopReason: "length" }),
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        parentSaw.push({ isError: last.isError, text: last.content[0]?.text });
        return ai.fauxAssistantMessage("fim");
      },
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });

    await agent.prompt("delegue");

    expect(parentSaw).toEqual([{ isError: true, text: expect.stringContaining("chegou ao limite da resposta") }]);
  });

  it("o modelo e as instrucoes sao perguntados a cada delegacao", async () => {
    const child = await createFauxModel();
    let asked = 0;
    const { faux, model, streamFn, ai, sub } = await setup({
      resolve: () => ({ model: child.model, streamFn: child.streamFn, instructions: `Delegacao ${++asked}.` }),
    });
    const seen: string[] = [];
    child.faux.setResponses([
      (context) => {
        seen.push(systemSeenBy(context).text);
        return child.ai.fauxAssistantMessage("um");
      },
      (context) => {
        seen.push(systemSeenBy(context).text);
        return child.ai.fauxAssistantMessage("dois");
      },
    ]);
    faux.setResponses([delegateCall(ai, { task: "x" }, "call-1"), delegateCall(ai, { task: "y" }, "call-2"), ai.fauxAssistantMessage("fim")]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });
    expect(asked).toBe(0);

    await agent.prompt("delegue");

    expect(seen).toEqual([expect.stringContaining("Delegacao 1."), expect.stringContaining("Delegacao 2.")]);
  });

  it("recusa de saida um nome permitido que nao existe no pool", async () => {
    const faux = await createFauxModel();

    expect(() =>
      createSubAgentCapability({ resolve: () => ({ model: faux.model, streamFn: faux.streamFn }), capabilities: [agenda], allow: ["agenda", "fantasma"] }),
    ).toThrow(/unknown capability "fantasma"/);
  });

  it("no ultimo nivel a delegacao some: com maxDepth 1 o filho nao pode delegar, com 2 pode e o neto nao", async () => {
    const depthSeen = async (maxDepth: number) => {
      const { faux, model, streamFn, ai, sub } = await setup({ allow: ["agenda", "sub-agent"], maxDepth });
      const levels: string[][] = [];
      const record = (context: Parameters<typeof systemSeenBy>[0]) => levels.push(systemSeenBy(context).tools);
      faux.setResponses(
        maxDepth === 1
          ? [
              delegateCall(ai, { task: "nivel 1" }, "call-1"),
              (context) => {
                record(context);
                return ai.fauxAssistantMessage("filho");
              },
              ai.fauxAssistantMessage("pai"),
            ]
          : [
              delegateCall(ai, { task: "nivel 1" }, "call-1"),
              (context) => {
                record(context);
                return delegateCall(ai, { task: "nivel 2" }, "call-2");
              },
              (context) => {
                record(context);
                return ai.fauxAssistantMessage("neto");
              },
              ai.fauxAssistantMessage("filho depois do neto"),
              ai.fauxAssistantMessage("pai"),
            ],
      );
      const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });
      await agent.prompt("delegue");
      return levels;
    };

    expect(await depthSeen(1)).toEqual([["list_agenda"]]);
    expect(await depthSeen(2)).toEqual([["list_agenda", "run_sub_agent"], ["list_agenda"]]);
  });

  it("o AbortSignal do pai interrompe o sub-agente em andamento", async () => {
    let childToolSignal: AbortSignal | undefined;
    let childStarted = false;
    const hanging = capability(
      "hang",
      "Hang.",
      tool("hang", async (_id, _params, signal) => {
        childToolSignal = signal;
        childStarted = true;
        await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        return { content: [{ type: "text", text: "interrompido" }], details: null };
      }),
    );
    const { faux, model, streamFn, ai, sub } = await setup({ capabilities: [hanging], allow: ["hang"] });
    faux.setResponses([
      delegateCall(ai, { task: "trave" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("hang", { text: "x" }, { id: "call-h" })], { stopReason: "toolUse" }),
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });

    const running = agent.prompt("delegue");
    while (!childStarted) await new Promise((resolve) => setTimeout(resolve, 5));
    agent.abort();
    await running;

    expect(childToolSignal?.aborted).toBe(true);
    const result = agent.state.messages.find((message) => message.role === "toolResult") as { content: { text: string }[]; isError: boolean };
    expect(result.isError).toBe(true);
  });

  it("o teto de tempo interrompe o sub-agente e o pai recebe o erro", async () => {
    const slow = capability(
      "slow",
      "Slow.",
      tool("slow", (_id, _params, signal) => new Promise((resolve) => signal?.addEventListener("abort", () => resolve({ content: [{ type: "text", text: "tarde" }], details: null }), { once: true }))),
    );
    const { faux, model, streamFn, ai, sub } = await setup({ capabilities: [slow], allow: ["slow"], timeoutMs: 30 });
    let seenByParent = "";
    faux.setResponses([
      delegateCall(ai, { task: "demore" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("slow", { text: "x" }, { id: "call-s" })], { stopReason: "toolUse" }),
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        seenByParent = `${last.isError}:${last.content[0]?.text}`;
        return ai.fauxAssistantMessage("desisti");
      },
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });

    await agent.prompt("delegue");

    expect(seenByParent).toBe(`true:${frameContent("ferramenta run_sub_agent", "The sub-agent timed out after 30 ms")}`);
  });

  it("o teto de turnos para o sub-agente e avisa o pai e o app", async () => {
    const finished: unknown[] = [];
    const { faux, model, streamFn, ai, sub } = await setup({
      maxTurns: 2,
      onFinish: (info) => finished.push(info),
    });
    let seenByParent = "";
    faux.setResponses([
      delegateCall(ai, { task: "gire" }),
      ...[1, 2].map((n) =>
        ai.fauxAssistantMessage([ai.fauxToolCall("list_agenda", { text: "x" }, { id: `loop-${n}` })], { stopReason: "toolUse" }),
      ),
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[] };
        seenByParent = last.content[0]?.text ?? "";
        return ai.fauxAssistantMessage("ok");
      },
    ]);
    const { agent } = await assembleAgent({ model, streamFn, capabilities: [sub] });

    await agent.prompt("delegue");

    expect(seenByParent).toContain("stopped at its limit of 2 turns");
    expect(finished).toEqual([{ depth: 1, task: "gire", turns: 2, limit: "turns" }]);
  });
});
