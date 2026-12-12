import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, runUpdate } from "@/test/fake-api/agent-runs";
import { FakeEventSource } from "@/test/fake-event-source";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { RECONNECT_MS, useAgentRun } = await import("./use-agent-run");

let api: FakeApi;
const install = (seed: Parameters<typeof createFakeApi>[0]["seed"]) => {
  api = createFakeApi({ areas: [agentRunsArea], seed });
  net.authedFetch.mockImplementation(api.authedFetch);
};
const texts = (result: { current: ReturnType<typeof useAgentRun> }) =>
  result.current.timeline.entries.flatMap((entry) => (entry.kind === "message" ? [entry.text] : []));
const streamAddresses = () => FakeEventSource.instances.map((source) => source.url);

beforeEach(() => {
  net.authedFetch.mockReset();
  FakeEventSource.install();
});
afterEach(() => {
  FakeEventSource.uninstall();
  vi.useRealTimers();
});

describe("execucao em andamento", () => {
  const seed = () => ({
    "agent-runs": [agentRunFixture({ id: "run-1", status: "running", startedAt: "2026-12-11T12:00:01.000Z" })],
    "agent-run-updates": [
      runUpdate("run-1", 1, "run.queued", { kind: "general-agent" }),
      runUpdate("run-1", 3, "message", { role: "user", text: "organize a semana" }),
      runUpdate("run-1", 4, "text", { delta: "Vou olhar " }),
    ],
  });

  test("reconstroi o log inteiro pelas paginas e abre o stream no cursor, sem perder nem repetir", async () => {
    install(seed());
    const { result } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());

    expect(texts(result)).toEqual(["organize a semana"]);
    expect(result.current.timeline.pending).toBe("Vou olhar ");
    expect(streamAddresses()).toEqual(["/api/agent-runs/run-1/stream?after=4"]);

    act(() => FakeEventSource.last?.open());
    expect(result.current.connection).toBe("live");
    act(() => {
      FakeEventSource.last?.push({ seq: 4, type: "text", data: { delta: "Vou olhar " } });
      FakeEventSource.last?.push({ seq: 5, type: "text", data: { delta: "as tarefas" } });
    });
    expect(result.current.timeline.pending).toBe("Vou olhar as tarefas");
  });

  test("o fim da execucao fecha o stream, nao o reabre e relê o detalhe", async () => {
    install(seed());
    const { result } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());
    const source = FakeEventSource.last as FakeEventSource;
    api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "succeeded", finishedAt: "2026-12-11T12:00:09.000Z" }));

    act(() => source.push({ seq: 5, type: "run.finished", data: { status: "succeeded", error: null } }));

    expect(source.close).toHaveBeenCalled();
    expect(result.current.status).toBe("succeeded");
    expect(result.current.connection).toBe("closed");
    await waitFor(() => expect(result.current.detail?.status).toBe("succeeded"));
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  test("queda que o navegador reconecta sozinho so mostra 'reconectando'", async () => {
    install(seed());
    const { result } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());
    act(() => FakeEventSource.last?.drop());
    expect(result.current.connection).toBe("reconnecting");
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  test("stream que o navegador abandonou com a execucao ainda em andamento reabre do ultimo cursor", async () => {
    install(seed());
    const { result } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());
    act(() => FakeEventSource.last?.push({ seq: 5, type: "text", data: { delta: "mais" } }));
    vi.useFakeTimers();
    await act(async () => {
      FakeEventSource.last?.fail();
      await vi.advanceTimersByTimeAsync(RECONNECT_MS + 50);
    });
    expect(streamAddresses()).toEqual(["/api/agent-runs/run-1/stream?after=4", "/api/agent-runs/run-1/stream?after=5"]);
    expect(result.current.connection).toBe("reconnecting");
  });

  test("stream abandonado porque a execucao acabou (204) encerra sem reabrir", async () => {
    install(seed());
    const { result } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());
    api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "failed", error: "sem modelo" }));
    await act(async () => FakeEventSource.last?.fail());
    await waitFor(() => expect(result.current.connection).toBe("closed"));
    expect(result.current.detail?.status).toBe("failed");
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  test("sair da tela fecha o stream", async () => {
    install(seed());
    const { unmount } = renderHook(() => useAgentRun("run-1"));
    await waitFor(() => expect(FakeEventSource.last).toBeDefined());
    const source = FakeEventSource.last as FakeEventSource;
    unmount();
    expect(source.close).toHaveBeenCalled();
  });
});

describe("execucao que ja acabou", () => {
  test("monta a conversa so pelas paginas, sem abrir stream", async () => {
    install({
      "agent-runs": [agentRunFixture({ id: "run-2", status: "succeeded", finishedAt: "2026-12-11T12:00:09.000Z" })],
      "agent-run-updates": [
        runUpdate("run-2", 1, "run.queued", { kind: "general-agent" }),
        runUpdate("run-2", 2, "message", { role: "user", text: "oi" }),
        runUpdate("run-2", 3, "message", { role: "assistant", text: "ola" }),
        runUpdate("run-2", 4, "run.finished", { status: "succeeded", error: null }),
      ],
    });
    const { result } = renderHook(() => useAgentRun("run-2"));
    await waitFor(() => expect(result.current.connection).toBe("closed"));
    expect(texts(result)).toEqual(["oi", "ola"]);
    expect(result.current.status).toBe("succeeded");
    expect(FakeEventSource.instances).toEqual([]);
  });

  test("execucao que nao existe vira erro, sem stream", async () => {
    install({});
    const { result } = renderHook(() => useAgentRun("sumiu"));
    await waitFor(() => expect(result.current.error).toBe("not_found"));
    expect(FakeEventSource.instances).toEqual([]);
  });
});
