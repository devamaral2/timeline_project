import { expect, test } from "vitest";
import type { AgentExecutor, AgentRunResult } from "../agents/agent-executor";
import { emptyUsage } from "../agents/agent-executor";
import { loadAgentProfile } from "../agents/agent-profile";
import { RequestProfileWorker } from "./request-profile-worker";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";

const result = (costUsd: number): AgentRunResult => ({
  status: "completed", response: "Feito.", touched: [], usage: { ...emptyUsage(), input: 120, output: 30, costUsd },
});

async function run(costUsd: number) {
  const store = new InMemoryRequestStore();
  store.seed({ id: "01REQ", prompt: "oi", kind: "chat", route: "steps", status: "running", turnId: "t1" });
  await store.beginSteps({ id: "01REQ" }, [{ id: "01STEP", agent: "geral", expected: "many" }]);
  const executor: AgentExecutor = { run: async () => result(costUsd) };
  const worker = new RequestProfileWorker({ store, executor, profile: (name) => loadAgentProfile(name), projects: { list: async () => [] } });

  await worker.run({ requestId: "01REQ", stepId: "01STEP" });
  return (await store.steps({ id: "01REQ" }))[0];
}

test("o passo guarda os tokens e o custo que o pi informou do turno", async () => {
  expect((await run(0.0123))?.usage).toEqual({ input: 120, output: 30, costUsd: 0.0123 });
});

test("o provedor que nao informa custo deixa o passo sem custo, e nao com custo zero", async () => {
  expect((await run(0))?.usage).toEqual({ input: 120, output: 30 });
});
