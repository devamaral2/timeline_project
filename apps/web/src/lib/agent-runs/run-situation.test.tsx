import { act, renderHook, waitFor } from "@testing-library/react";
import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { agentRunFixture } from "@/test/fake-api/agent-runs";

const api = vi.hoisted(() => ({ setAgentRunSituation: vi.fn() }));
vi.mock("@/lib/api/agent-runs", () => ({ setAgentRunSituation: api.setAgentRunSituation }));

const { resetRunSituations, useRunSituations } = await import("./run-situation");

const done = (id: string, situation?: TaskSituation): AgentRunDto =>
  agentRunFixture({ id, status: "succeeded", ...(situation ? { meta: { situation } } : {}) });

/** Uma promessa que o teste resolve ou rejeita quando quiser: segura a resposta do PUT. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  api.setAgentRunSituation.mockReset();
  window.localStorage.clear();
  resetRunSituations();
});

test("escolher a situação grava no servidor: PUT da execução com a escolha", async () => {
  api.setAgentRunSituation.mockResolvedValue(done("r1", "bookmarked"));
  const { result } = renderHook(() => useRunSituations());

  let saved = false;
  await act(async () => { saved = await result.current.set("r1", "bookmarked"); });

  expect(api.setAgentRunSituation).toHaveBeenCalledTimes(1);
  expect(api.setAgentRunSituation).toHaveBeenCalledWith("r1", "bookmarked");
  expect(saved).toBe(true);
});

test("a escolha vale na hora, antes de o servidor responder, e ganha do valor velho que a lista trouxe", async () => {
  const pending = deferred<AgentRunDto>();
  api.setAgentRunSituation.mockReturnValue(pending.promise);
  const { result } = renderHook(() => useRunSituations());
  const stale = done("r1", "reviewed");
  expect(result.current.situationOf(stale)).toBe("reviewed");

  let outcome: Promise<boolean> = Promise.resolve(false);
  act(() => { outcome = result.current.set("r1", "bookmarked"); });
  expect(result.current.situationOf(stale)).toBe("bookmarked");

  await act(async () => { pending.resolve(done("r1", "bookmarked")); await outcome; });
  expect(result.current.situationOf(stale)).toBe("bookmarked");
});

test("se o servidor recusa, a escolha volta ao valor de antes e set devolve falso", async () => {
  const pending = deferred<AgentRunDto>();
  api.setAgentRunSituation.mockReturnValue(pending.promise);
  const { result } = renderHook(() => useRunSituations());
  const run = done("r1", "reviewed");

  let outcome: Promise<boolean> = Promise.resolve(true);
  act(() => { outcome = result.current.set("r1", "bookmarked"); });
  expect(result.current.situationOf(run)).toBe("bookmarked");

  let saved = true;
  await act(async () => { pending.reject(new Error("500")); saved = await outcome; });
  expect(saved).toBe(false);
  expect(result.current.situationOf(run)).toBe("reviewed");
});

test("depois de gravar, relê a lista e passa a valer o que o servidor devolve, não a escolha em memória", async () => {
  api.setAgentRunSituation.mockResolvedValue(done("r1", "bookmarked"));
  const reload = vi.fn().mockResolvedValue(undefined);
  const { result } = renderHook(() => useRunSituations(reload));
  const afterReload = done("r1", "bookmarked");

  await act(async () => { await result.current.set("r1", "bookmarked"); });
  expect(reload).toHaveBeenCalledOnce();
  expect(result.current.situationOf(afterReload)).toBe("bookmarked");

  // Outro aparelho muda depois: a lista nova manda, porque a escolha em memória já foi entregue ao servidor.
  expect(result.current.situationOf(done("r1", "reviewed"))).toBe("reviewed");
});

test("a escolha não se perde se a releitura falha: fica a que o servidor confirmou", async () => {
  api.setAgentRunSituation.mockResolvedValue(done("r1", "bookmarked"));
  const reload = vi.fn().mockRejectedValue(new Error("rede"));
  const { result } = renderHook(() => useRunSituations(reload));

  let saved = false;
  await act(async () => { saved = await result.current.set("r1", "bookmarked"); });
  expect(saved).toBe(true);
  expect(result.current.situationOf(done("r1", "reviewed"))).toBe("bookmarked");
});

test("uma escolha nova no meio da anterior vale; a falha da primeira não desfaz a segunda", async () => {
  const first = deferred<AgentRunDto>();
  const second = deferred<AgentRunDto>();
  api.setAgentRunSituation.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { result } = renderHook(() => useRunSituations());
  const run = done("r1");

  let one: Promise<boolean> = Promise.resolve(false);
  let two: Promise<boolean> = Promise.resolve(false);
  act(() => { one = result.current.set("r1", "bookmarked"); });
  act(() => { two = result.current.set("r1", "reviewed"); });
  await act(async () => { first.reject(new Error("500")); await one; });
  expect(result.current.situationOf(run)).toBe("reviewed");

  await act(async () => { second.resolve(done("r1", "reviewed")); await two; });
  expect(result.current.situationOf(run)).toBe("reviewed");
});

test("a mesma escolha vale em todas as telas que leem (outro hook no mesmo navegador)", async () => {
  const pending = deferred<AgentRunDto>();
  api.setAgentRunSituation.mockReturnValue(pending.promise);
  const writer = renderHook(() => useRunSituations());
  const reader = renderHook(() => useRunSituations());

  act(() => { void writer.result.current.set("r1", "reviewed"); });
  await waitFor(() => expect(reader.result.current.situationOf(done("r1"))).toBe("reviewed"));
  await act(async () => { pending.resolve(done("r1", "reviewed")); });
});

test("sem situação do servidor vale o que este navegador guardava antes da rota existir; e nada novo é guardado lá", async () => {
  window.localStorage.setItem("braid.agent-run-situations.v1", JSON.stringify({ velha: "bookmarked" }));
  api.setAgentRunSituation.mockResolvedValue(done("r1", "reviewed"));
  const { result } = renderHook(() => useRunSituations());
  expect(result.current.situationOf(done("velha"))).toBe("bookmarked");
  expect(result.current.situationOf(done("velha", "reviewed"))).toBe("reviewed");

  await act(async () => { await result.current.set("r1", "reviewed"); });
  expect(JSON.parse(window.localStorage.getItem("braid.agent-run-situations.v1") as string)).toEqual({ velha: "bookmarked" });
});

test("a execução aberta ou o registro automático não têm situação", () => {
  const { result } = renderHook(() => useRunSituations());
  expect(result.current.situationOf(agentRunFixture({ id: "aberta", status: "running" }))).toBeNull();
});
