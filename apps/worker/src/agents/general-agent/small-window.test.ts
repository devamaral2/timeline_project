import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { describe, expect, test } from "vitest";
import { fitSmallWindow, TOOL_DETAILS_CAPABILITY } from "./small-window";

const tool = (name: string, description: string, execute: AnyAgentTool["execute"] = async () => ({ content: [{ type: "text", text: name }], details: {} })): AnyAgentTool =>
  ({ name, label: name, description, parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }, execute }) as unknown as AnyAgentTool;
const LONG = `Searches the web. ${"Every detail of it. ".repeat(80)}`;
const named = (capabilities: readonly AgentCapability[], name: string) => capabilities.flatMap((capability) => capability.tools ?? []).find((item) => item.name === name) as AnyAgentTool;
const textOf = (result: Awaited<ReturnType<AnyAgentTool["execute"]>>) => result.content.map((part) => (part.type === "text" ? part.text : "")).join("");

describe("as tools numa janela pequena", () => {
  test("a pequena e a de todo dia ficam inteiras; a grande e rara vira uma frase, com os detalhes a pedido", async () => {
    const small = tool("web_open", "Opens a page.");
    const everyday = tool("create_task", LONG);
    const fitted = await fitSmallWindow([{ name: "web", instruction: "Cite sources.", tools: [small, tool("web_search", LONG), everyday] }]);

    expect(named(fitted, "web_open")).toBe(small);
    expect(named(fitted, "create_task")).toBe(everyday);
    expect(named(fitted, "web_search").description).toBe('Searches the web. Before the first use, call tool_details with "web_search" to learn its arguments.');
    expect(fitted.at(-1)?.name).toBe(TOOL_DETAILS_CAPABILITY);
    const details = textOf(await named(fitted, "tool_details").execute("1", { tool: "web_search" } as never));
    expect(details).toContain(LONG);
    expect(details).toContain('"required":["query"]');
    await expect(named(fitted, "tool_details").execute("1", { tool: "web_open" } as never)).rejects.toThrow("web_search");
  });

  test("a instrucao longa so das tools resumidas vai com os detalhes, e nada se perde", async () => {
    const instruction = "Step by step. ".repeat(200);
    const fitted = await fitSmallWindow([{ name: "videos", instruction, tools: [tool("make_video", LONG)] }]);
    expect(fitted[0]?.instruction).toBeUndefined();
    expect(textOf(await named(fitted, "tool_details").execute("1", { tool: "make_video" } as never))).toContain(instruction);
  });

  test("os argumentos errados nao chegam a tool: o erro ja ensina os certos", async () => {
    const calls: unknown[] = [];
    const real = tool("web_search", LONG, async (_id, params) => { calls.push(params); return { content: [{ type: "text", text: "ok" }], details: {} }; });
    const fitted = named(await fitSmallWindow([{ name: "web", tools: [real] }]), "web_search");

    await expect(fitted.execute("1", { q: "x" } as never)).rejects.toThrow(/Arguments \(JSON Schema\)/);
    expect(calls).toEqual([]);
    expect(textOf(await fitted.execute("2", { query: "x" } as never))).toBe("ok");
    expect(calls).toEqual([{ query: "x" }]);
  });

  test("sem tool grande nada muda", async () => {
    const capabilities = [{ name: "web", tools: [tool("web_open", "Opens a page.")] }];
    expect(await fitSmallWindow(capabilities)).toEqual(capabilities);
  });

  test("a declaracao curta guarda os nomes, os tipos e o que e obrigatorio: sem eles o llama-server so deixaria escrever {}", async () => {
    const schedule = { ...tool("create_custom_type", LONG), parameters: {
      type: "object", required: ["name", "mode"], additionalProperties: false,
      properties: { name: { type: "string", minLength: 1, description: "The name." }, mode: { type: "string", enum: ["once", "repeat"] }, time: { type: "string", pattern: "^[0-2]\\d:[0-5]\\d$" }, until: { type: "string", pattern: "x".repeat(200) }, description: { type: "string", description: "What it does." } },
    } } as unknown as AnyAgentTool;
    const item = { type: "object", properties: Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`field_${index}`, { type: "string" }])) };
    const nested = { ...tool("apply_changes", LONG), parameters: {
      type: "object", required: ["tasks"],
      properties: { tasks: { type: "array", items: item }, note: { anyOf: [item, { type: "null" }, { ...item, description: "again" }] } },
    } } as unknown as AnyAgentTool;
    const fitted = await fitSmallWindow([{ name: "app", tools: [schedule, nested] }]);

    expect(named(fitted, "create_custom_type").parameters).toEqual({
      type: "object", required: ["name", "mode"], additionalProperties: false,
      properties: { name: { type: "string" }, mode: { type: "string", enum: ["once", "repeat"] }, time: { type: "string", pattern: "^[0-2]\\d:[0-5]\\d$" }, until: { type: "string" }, description: { type: "string" } },
    });
    expect(named(fitted, "apply_changes").parameters).toEqual({
      type: "object", required: ["tasks"], properties: { tasks: { type: "array" }, note: { anyOf: [{ type: "object" }, { type: "null" }] } },
    });
  });
});
