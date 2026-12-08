import type { ClaudeCommandDto, ModelSelection } from "@repo/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { loadClaudeCommands, nextTurnIsClaudeCode, resetClaudeCommandsForTests, useClaudeCommands } from "./claude-commands";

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

const CLAUDE: ModelSelection = { provider: "claude_code", model: "default", effort: "medium" };
const SONNET: ModelSelection = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" };

test("os comandos seguem a rota da proxima mensagem, a mesma que o envio usa", () => {
  const next = (agentMode: "hermes" | "model" | null, route: { mode: "hermes" | "model" | null } | null, conversationModel?: ModelSelection) =>
    nextTurnIsClaudeCode({ agentMode, route, conversationModel, picked: CLAUDE });

  // Conversa nova: vale o seletor, fora do Hermes.
  expect(next(null, null)).toBe(true);
  expect(next("hermes", null)).toBe(false);
  // A conversa do Hermes nao fixa modelo: o modo modelo (ou /app) depois dela abre outra conversa, com o seletor.
  expect(next("model", { mode: "hermes" })).toBe(true);
  expect(next(null, { mode: "hermes" })).toBe(true);
  // A do assistente segue nele fora de um modo; no modo modelo, abre outra com o seletor.
  expect(next(null, { mode: null })).toBe(false);
  expect(next(null, { mode: null }, SONNET)).toBe(false);
  expect(next("model", { mode: null })).toBe(true);
  // A do modelo segue com o modelo dela, no modo ou depois de /app.
  expect(next("model", { mode: "model" }, SONNET)).toBe(false);
  expect(next(null, { mode: "model" }, SONNET)).toBe(false);
  expect(next(null, { mode: "model" }, CLAUDE)).toBe(true);
});
