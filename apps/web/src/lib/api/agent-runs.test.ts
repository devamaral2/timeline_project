import { beforeEach, expect, test, vi } from "vitest";
import { getAgentRun, listAgentRuns, setAgentRunSituation } from "./agent-runs";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

beforeEach(() => {
  net.authedFetch.mockReset();
  net.authedFetch.mockResolvedValue([]);
});

const urlOfCall = (): string => String(net.authedFetch.mock.calls.at(-1)?.[0]);

// ADR 0046: as rotas de execucao devolvem Concluida com a fase waiting para o cliente que nao avisa; o web conhece Aguardando resposta.
test("as leituras e a decisao de uma execucao avisam que o cliente conhece Aguardando resposta", async () => {
  await listAgentRuns({ projectId: "p1", limit: 5 });
  expect(urlOfCall()).toBe("/api/agent-runs?projectId=p1&limit=5&acceptStatus=awaiting_user");

  await getAgentRun("run 1");
  expect(urlOfCall()).toBe("/api/agent-runs/run%201?acceptStatus=awaiting_user");

  await setAgentRunSituation("run-1", "to_review");
  expect(urlOfCall()).toBe("/api/agent-runs/run-1/situation?acceptStatus=awaiting_user");
});
