import type { TurnCacheSummaryDto } from "@repo/contracts";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CacheDetails, MetricCard } from "./cache-summary";

const summary: TurnCacheSummaryDto = {
  rounds: 2,
  inputTokens: 20_000,
  uncachedInputTokens: 2_000,
  outputTokens: 300,
  cacheReadTokens: 15_000,
  cacheWriteTokens: 3_000,
  cacheWrite1hTokens: 0,
  cachedTokens: 18_000,
  hitRate: 0.75,
  costUsd: 0.018,
  savingsUsd: 0.0277,
  readSavingsUsd: 0.0285,
  writePremiumUsd: 0.0008,
  ttlSeconds: 300,
  expiresAt: "2026-12-16T18:05:00.000Z",
  ttlKind: "guaranteed",
};

describe("MetricCard e CacheDetails", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renderiza Dados gerais no formato de card com grade", () => {
    render(
      <MetricCard
        title="Dados gerais"
        ariaLabel="Dados gerais do pedido"
        rows={[
          { label: "Duração", value: "3,5 s" },
          { label: "Passos", value: "4" },
          { label: "Modelo", value: "claude-sonnet-5-5" },
        ]}
      />,
    );

    expect(screen.getByRole("region", { name: "Dados gerais do pedido" })).toBeInTheDocument();
    expect(screen.getByText("Dados gerais")).toBeInTheDocument();
    expect(screen.getByText("3,5 s")).toBeInTheDocument();
    expect(screen.getByText("claude-sonnet-5-5")).toBeInTheDocument();
  });

  it("exibe todas as metricas de cache da consulta e atualiza a expiracao ao vivo", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T18:04:58.000Z"));

    render(<CacheDetails cache={summary} live />);

    expect(screen.getByText("Cache da consulta")).toBeInTheDocument();
    // Fechada, a gaveta mostra so a linha de resumo, com a contagem ao vivo.
    expect(screen.getByText("Cache ativo · 18,0k em cache (75% acerto) · economia +US$ 0,0277 · expira em 2s (15:05:00)")).toBeInTheDocument();
    expect(screen.queryByText("15,0k (75%)")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cache da consulta/ }));

    expect(screen.getByText("15,0k (75%)")).toBeInTheDocument();
    expect(screen.getByText("3,0k")).toBeInTheDocument();
    expect(screen.getByText("18,0k")).toBeInTheDocument();
    expect(screen.getByText("+US$ 0,0277")).toBeInTheDocument();
    expect(screen.getByText("expira em 2s (15:05:00)")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getAllByText(/expirado/)).toHaveLength(2);
  });
});
