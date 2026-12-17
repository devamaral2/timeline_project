import { describe, expect, test } from "vitest";
import type { CompatUpdate } from "./ports";
import { cacheSummaryOf, foldUpdates } from "./update-fold";

let seq = 0;
const at = (second: number) => new Date(Date.UTC(2026, 8, 14, 14, 48, second));
const update = (type: string, data: unknown, second = ++seq): CompatUpdate => ({ seq: ++seq, type, at: at(second), data });
const assistant = (value: string, toolCalls?: Array<{ id: string; name: string }>) =>
  update("message", { role: "assistant", text: value, ...(toolCalls ? { toolCalls } : {}) });

describe("foldUpdates", () => {
  test("o passo que abre e fecha com o mesmo id e um so, com o ultimo estado e os horarios dos dois", () => {
    const folded = foldUpdates([
      update("step.started", { id: "s1", agent: "query", label: "Consultando", status: "running" }, 1),
      update("step.finished", { id: "s1", agent: "query", label: "Consultando", status: "failed", errorCode: "unavailable" }, 4),
    ]);

    expect(folded.steps).toEqual([expect.objectContaining({
      id: "s1", status: "failed", errorCode: "unavailable", startedAt: at(1), finishedAt: at(4),
    })]);
  });

  test("a resposta e a ultima mensagem do assistente sem chamada de ferramenta; a que chama ferramenta e comentario", () => {
    const folded = foldUpdates([
      assistant("Vou ver a agenda.", [{ id: "c1", name: "list_tasks" }]),
      update("message", { role: "tool", text: "[]", toolName: "list_tasks", isError: false }),
      assistant("Nada marcado."),
      assistant("Resposta final."),
    ]);

    expect(folded.answer).toBe("Resposta final.");
    expect(folded.comments.map((comment) => comment.text)).toEqual(["Vou ver a agenda."]);
  });

  test("o raciocinio de cada mensagem do assistente entra na ordem, mesmo a da rodada que so pensa e chama ferramenta", () => {
    const folded = foldUpdates([
      update("message", { role: "assistant", text: "", thinking: "Preciso ver a agenda antes.", toolCalls: [{ id: "c1", name: "list_tasks" }] }),
      update("message", { role: "tool", text: "[]", toolName: "list_tasks", isError: false }),
      update("message", { role: "assistant", text: "Nada marcado.", thinking: "  Respondo em portugues.  " }),
      assistant("Sem raciocinio."),
    ]);

    expect(folded.thoughts.map((thought) => thought.text)).toEqual(["Preciso ver a agenda antes.", "  Respondo em portugues.  "]);
    expect(folded.answer).toBe("Sem raciocinio.");
    expect(folded.comments).toEqual([]);
  });

  test("sem mensagem que feche, a resposta e o texto transmitido; uma mensagem depois dele o substitui", () => {
    const streamed = foldUpdates([update("text", { delta: "Voce " }), update("text", { delta: "tem" })]);
    const replaced = foldUpdates([update("text", { delta: "rascunho" }), assistant("Final.")]);

    expect(streamed.answer).toBe("Voce tem");
    expect(replaced.answer).toBe("Final.");
  });

  test("o toque repetido numa entidade a funde: criar e alterar segue create, apagar vale, os vinculos somam", () => {
    const touch = (operation: string, linkedTo: unknown[] = [], name?: string) =>
      update("entity.touched", { kind: "artifact", id: "a1", operation, linkedTo, ...(name ? { name } : {}) });

    const created = foldUpdates([touch("create"), touch("update", [{ kind: "task", id: "t1" }], "Pauta")]);
    const deleted = foldUpdates([touch("update"), touch("delete")]);
    const recreated = foldUpdates([touch("delete"), touch("update")]);

    expect(created.touched).toEqual([{ kind: "artifact", id: "a1", operation: "create", name: "Pauta", linkedTo: [{ kind: "task", id: "t1" }] }]);
    expect(deleted.touched[0]?.operation).toBe("delete");
    expect(recreated.touched[0]?.operation).toBe("update");
  });

  test("o uso soma as chamadas e guarda o provedor e o modelo da ultima; quem respondeu, o progresso e o titulo ficam com o ultimo", () => {
    const folded = foldUpdates([
      update("usage", { provider: "anthropic", model: "a", inputTokens: 10, outputTokens: 2, costUsd: 0.5 }),
      update("usage", { provider: "openai", model: "b", inputTokens: 5, outputTokens: 1, costUsd: 0.25 }),
      update("answered.by", { provider: "openai", model: "b", effort: "high" }),
      update("progress", { text: "primeiro" }),
      update("progress", { text: "segundo" }),
      update("title", { text: "Um titulo" }),
    ]);

    expect(folded.usage).toMatchObject({ inputTokens: 15, outputTokens: 3, costUsd: 0.75, calls: 2, last: { provider: "openai", model: "b" } });
    expect(folded.usage.rounds).toHaveLength(2);
    expect(folded.answeredBy).toEqual({ provider: "openai", model: "b", effort: "high" });
    expect([folded.progress, folded.title]).toEqual(["segundo", "Um titulo"]);
  });

  test("agrega cache por rodada e produz TurnCacheSummaryDto com prefixo quente da ultima rodada", () => {
    const folded = foldUpdates([
      update("usage", {
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        round: 1,
        inputTokens: 12000,
        outputTokens: 200,
        cacheReadTokens: 0,
        cacheWriteTokens: 10000,
        cacheWrite1hTokens: 10000,
        costUsd: 0.04,
        cacheSavingsUsd: -0.02,
        cacheReadSavingsUsd: 0,
        cacheWritePremiumUsd: 0.02,
        cacheTtlSeconds: 3600,
        cacheExpiresAt: "2026-09-14T15:48:00.000Z",
        cacheTtlKind: "guaranteed",
      }),
      update("usage", {
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        round: 2,
        inputTokens: 13000,
        outputTokens: 150,
        cacheReadTokens: 11000,
        cacheWriteTokens: 1000,
        cacheWrite1hTokens: 1000,
        costUsd: 0.01,
        cacheSavingsUsd: 0.0189,
        cacheReadSavingsUsd: 0.0209,
        cacheWritePremiumUsd: 0.002,
        cacheTtlSeconds: 3600,
        cacheExpiresAt: "2026-09-14T15:49:00.000Z",
        cacheTtlKind: "guaranteed",
      }),
    ]);

    const summary = cacheSummaryOf(folded.usage);
    expect(summary).toBeDefined();
    expect(summary).toMatchObject({
      rounds: 2,
      inputTokens: 25000,
      uncachedInputTokens: 3000,
      outputTokens: 350,
      cacheReadTokens: 11000,
      cacheWriteTokens: 11000,
      cacheWrite1hTokens: 11000,
      cachedTokens: 12000,
      ttlSeconds: 3600,
      expiresAt: "2026-09-14T15:49:00.000Z",
      ttlKind: "guaranteed",
    });
    expect(summary?.hitRate).toBeCloseTo(11000 / 25000, 6);
    expect(summary?.savingsUsd).toBeCloseTo(-0.0011, 6);
  });

  test("o tipo desconhecido e a forma invalida sao ignorados, sem derrubar a leitura", () => {
    const folded = foldUpdates([
      update("tipo.novo", { qualquer: "coisa" }),
      update("step.started", { id: "s1" }),
      update("usage", { provider: "ninguem", model: "x" }),
      update("progress", { text: "ok" }),
    ]);

    expect(folded.steps).toEqual([]);
    expect(folded.usage.calls).toBe(0);
    expect(folded.progress).toBe("ok");
  });
});
