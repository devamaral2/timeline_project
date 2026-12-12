import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { describe, expect, test } from "vitest";
import { appliedCalls, createWriteCapability } from "./write-capability";

const tool = (name: string, calls: string[] = []): AnyAgentTool => ({
  name,
  label: name,
  description: name,
  parameters: { type: "object", properties: {} },
  execute: async (toolCallId: string) => {
    calls.push(toolCallId);
    return { content: [{ type: "text" as const, text: "ok" }], details: null };
  },
});
const domain = (calls: string[]): AgentCapability => ({
  name: "domain",
  tools: ["list_tasks", "list_artifacts", "create_task", "create_artifact", "update_task", "update_artifact", "apply_changes"].map((name) => tool(name, calls)),
});
const signal = new AbortController().signal;
const callOf = (capability: AgentCapability, name: string, id: string) => capability.tools?.find((candidate) => candidate.name === name)?.execute(id, {} as never, signal);

describe("createWriteCapability", () => {
  test("so apply_changes e as duas leituras: as ferramentas que gravam aos poucos ficam de fora", () => {
    expect(createWriteCapability(domain([])).tools?.map((candidate) => candidate.name)).toEqual(["list_tasks", "list_artifacts", "apply_changes"]);
  });

  test("a segunda chamada diferente de apply_changes e recusada; repetir a mesma passa; uma recusada antes nao conta", async () => {
    const calls: string[] = [];
    const capability = createWriteCapability(domain(calls));
    await callOf(capability, "apply_changes", "c1");
    await callOf(capability, "apply_changes", "c1");
    await expect(callOf(capability, "apply_changes", "c2")).rejects.toThrow(/already saved/);
    expect(calls).toEqual(["c1", "c1"]);
  });

  test("o que a transcricao ja tem vale: uma retomada nao grava outro lote com outro id", async () => {
    const calls: string[] = [];
    const capability = createWriteCapability(domain(calls), ["c1"]);
    await expect(callOf(capability, "apply_changes", "c9")).rejects.toThrow(/already saved/);
    await callOf(capability, "apply_changes", "c1");
    expect(calls).toEqual(["c1"]);
  });

  test("uma chamada que falhou nao fecha a porta: o modelo pode corrigir e chamar de novo", async () => {
    let attempt = 0;
    const flaky: AnyAgentTool = {
      ...tool("apply_changes"),
      execute: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error("invalid");
        return { content: [{ type: "text" as const, text: "ok" }], details: null };
      },
    };
    const capability = createWriteCapability({ name: "domain", tools: [flaky] });
    await expect(callOf(capability, "apply_changes", "bad")).rejects.toThrow("invalid");
    await expect(callOf(capability, "apply_changes", "good")).resolves.toBeDefined();
  });
});

describe("appliedCalls", () => {
  test("le da transcricao so os apply_changes que deram certo", () => {
    expect(
      appliedCalls([
        { role: "user" },
        { role: "toolResult", toolName: "apply_changes", toolCallId: "ok", isError: false },
        { role: "toolResult", toolName: "apply_changes", toolCallId: "bad", isError: true },
        { role: "toolResult", toolName: "list_tasks", toolCallId: "other", isError: false },
      ]),
    ).toEqual(["ok"]);
  });
});
