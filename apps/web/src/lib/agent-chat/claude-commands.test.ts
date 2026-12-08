import type { ClaudeCommandDto } from "@repo/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { loadClaudeCommands, resetClaudeCommandsForTests, useClaudeCommands } from "./claude-commands";

const api = vi.hoisted(() => ({ getClaudeCommands: vi.fn() }));
vi.mock("@/lib/api/requests", async (original) => ({
  ...(await original<typeof import("@/lib/api/requests")>()),
  getClaudeCommands: api.getClaudeCommands,
}));

const command = (name: string): ClaudeCommandDto => ({ name, description: "", argumentHint: "", source: "builtin" });

afterEach(() => {
  resetClaudeCommandsForTests();
  api.getClaudeCommands.mockReset();
  vi.useRealTimers();
});

test("a lista lida e da conta que a leu: outra conta na mesma aba le a dela e nunca ve a do dono", async () => {
  // A API responde 404 a quem nao e o dono.
  api.getClaudeCommands.mockResolvedValueOnce([command("context")]).mockRejectedValue(new Error("404"));
  expect(await loadClaudeCommands("dono")).toEqual([command("context")]);
  await expect(loadClaudeCommands("outra")).rejects.toThrow("404");

  const { result } = renderHook(() => useClaudeCommands("outra", true, false));
  await act(async () => {});
  expect(result.current).toEqual([]);
  expect(api.getClaudeCommands).toHaveBeenCalledTimes(3);
});

test("a barra \"/\" que abre le de novo depois do tempo do cache, e uma falha tenta de novo na proxima", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  api.getClaudeCommands.mockRejectedValueOnce(new Error("rede")).mockResolvedValue([command("context")]);
  const { result, rerender } = renderHook(({ asking }) => useClaudeCommands("dono", true, asking), { initialProps: { asking: false } });
  await act(async () => {});
  expect(result.current).toEqual([]);

  rerender({ asking: true });
  await waitFor(() => expect(result.current).toEqual([command("context")]));
  expect(api.getClaudeCommands).toHaveBeenCalledTimes(2);

  rerender({ asking: false });
  rerender({ asking: true });
  await act(async () => {});
  expect(api.getClaudeCommands).toHaveBeenCalledTimes(2);

  vi.setSystemTime(Date.now() + 5 * 60 * 1000);
  rerender({ asking: false });
  await act(async () => {});
  expect(api.getClaudeCommands).toHaveBeenCalledTimes(3);
});
