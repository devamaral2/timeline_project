import { describe, expect, it } from "vitest";
import { assembleAgent } from "./assemble-agent";
import type { AgentCapability } from "./capability";
import type { AnyAgentTool } from "./pi";
import { createFauxModel, systemSeenBy } from "./testing/faux";

const tool = (name: string, run: (params: { text: string }) => string = (params) => params.text): AnyAgentTool => ({
  name,
  label: name,
  description: `Ferramenta ${name}`,
  parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  execute: async (_id, params: { text: string }) => ({ content: [{ type: "text", text: run(params) }], details: null }),
});

const agenda: AgentCapability = {
  name: "agenda",
  tools: [tool("list_agenda")],
  instruction: "Use list_agenda para consultar a agenda.",
};
const web: AgentCapability = {
  name: "web",
  tools: [tool("read_page")],
  instruction: "Use read_page para ler uma pagina.",
};

describe("montador de agente", () => {
  it("so poe no contexto do modelo o prompt e as ferramentas das capabilities ativas", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    const seen: ReturnType<typeof systemSeenBy>[] = [];
    faux.setResponses([
      (context) => {
        seen.push(systemSeenBy(context));
        return ai.fauxAssistantMessage("ok");
      },
    ]);
    const { agent } = await assembleAgent({
      model,
      streamFn,
      instructions: "Voce e o agente da agenda.",
      capabilities: [agenda, web],
      active: ["agenda"],
    });

    await agent.prompt("oi");

    expect(seen).toHaveLength(1);
    expect(seen[0]?.tools).toEqual(["list_agenda"]);
    expect(seen[0]?.text).toContain("Voce e o agente da agenda.");
    expect(seen[0]?.text).toContain("Use list_agenda");
    expect(seen[0]?.text).not.toContain("read_page");
  });

  it("sem lista de ativas, todas entram; uma lista vazia deixa o agente so com o prompt base", async () => {
    const { model, streamFn } = await createFauxModel();

    const all = await assembleAgent({ model, streamFn, capabilities: [agenda, web] });
    const none = await assembleAgent({ model, streamFn, capabilities: [agenda, web], active: [] });

    expect(all.agent.state.tools.map((t) => t.name)).toEqual(["list_agenda", "read_page"]);
    expect(none.agent.state.tools).toEqual([]);
  });

  it("recusa uma capability desconhecida, duas com o mesmo nome e duas ferramentas com o mesmo nome", async () => {
    const { model, streamFn } = await createFauxModel();
    const clash: AgentCapability = { name: "outra", tools: [tool("list_agenda")] };

    await expect(assembleAgent({ model, streamFn, capabilities: [agenda], active: ["nao-existe"] })).rejects.toThrow(
      /Unknown capability "nao-existe"/,
    );
    await expect(assembleAgent({ model, streamFn, capabilities: [agenda, agenda] })).rejects.toThrow(/Duplicate/);
    await expect(assembleAgent({ model, streamFn, capabilities: [agenda, clash] })).rejects.toThrow(
      /Two active capabilities declare the tool "list_agenda"/,
    );
    // A que esta inativa nao colide com ninguem.
    await expect(assembleAgent({ model, streamFn, capabilities: [agenda, clash], active: ["outra"] })).resolves.toBeTruthy();
  });

  it("executa a ferramenta que o modelo pede e devolve o resultado a ele", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    const toolResults: string[] = [];
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("list_agenda", { text: "hoje" }, { id: "call-1" })], {
        stopReason: "toolUse",
      }),
      (context) => {
        const last = context.messages.at(-1) as { role: string; content: { text: string }[] };
        toolResults.push(last.content[0]?.text ?? "");
        return ai.fauxAssistantMessage("pronto");
      },
    ]);
    const { agent } = await assembleAgent({
      model,
      streamFn,
      capabilities: [{ name: "agenda", tools: [tool("list_agenda", (params) => `agenda de ${params.text}`)] }],
    });

    await agent.prompt("o que tenho hoje?");

    expect(toolResults).toEqual(["agenda de hoje"]);
  });

  it("chama o dispose das ativas, da ultima para a primeira, e um dispose que falha nao impede os outros", async () => {
    const { model, streamFn } = await createFauxModel();
    const order: string[] = [];
    const make = (name: string, fail = false): AgentCapability => ({
      name,
      dispose: () => {
        order.push(name);
        if (fail) throw new Error(`falha em ${name}`);
      },
    });
    const assembled = await assembleAgent({
      model,
      streamFn,
      capabilities: [make("a"), make("b", true), make("c"), make("inativa")],
      active: ["a", "b", "c"],
    });

    const errors = await assembled.dispose();

    expect(order).toEqual(["c", "b", "a"]);
    expect(errors).toHaveLength(1);
  });

  it("para no teto de turnos quando o modelo continua pedindo ferramentas", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses(
      [1, 2, 3, 4].map((n) =>
        ai.fauxAssistantMessage([ai.fauxToolCall("list_agenda", { text: "x" }, { id: `call-${n}` })], {
          stopReason: "toolUse",
        }),
      ),
    );
    const assembled = await assembleAgent({ model, streamFn, capabilities: [agenda], maxTurns: 2 });

    await assembled.agent.prompt("loop");

    expect(assembled.turnLimitReached()).toBe(true);
    expect(faux.state.callCount).toBe(2);
  });
});
