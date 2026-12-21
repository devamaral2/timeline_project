"use client";

import type { ComputerPowerState } from "@repo/contracts/computer-power";
import { useCallback, useEffect, useState } from "react";
import { wakeComputer } from "@/lib/api/computer-power";

export type ComputerPower =
  /** O primeiro pedido ainda não voltou. */
  | { kind: "checking" }
  | { kind: "waking" }
  | { kind: "waiting"; awake?: number; max?: number }
  | { kind: "failed" }
  /** Ligado, ou não há o que ligar (modo local, instalação sem computadores): a tela segue o caminho dela. */
  | { kind: "ready" };

const ASK_WAKING_MS = 1000;
const ASK_WAITING_MS = 2000;
/** Ligado, renova o uso: o auth o considera vencido depois de 2 minutos sem notícia. */
const ASK_RUNNING_MS = 30_000;
const ASK_AFTER_ERROR_MS = 5000;

function powerOf(state: ComputerPowerState): ComputerPower {
  if (state.state === "waking") return { kind: "waking" };
  if (state.state === "waiting") return { kind: "waiting", awake: state.awake, max: state.max };
  if (state.state === "start_failed") return { kind: "failed" };
  return { kind: "ready" };
}

/**
 * Acorda o computador da pessoa e acompanha até ele ligar. `keepAwake` segue renovando o uso enquanto a tela está aberta; sem ele
 * o pedido para quando o computador liga, e o prazo de sono conta daí. `retryFirst` tenta na hora o que não tinha ligado.
 */
export function useComputerPower(enabled: boolean, { keepAwake = false, retryFirst = false } = {}): { power: ComputerPower; retry: () => void } {
  const [power, setPower] = useState<ComputerPower>({ kind: "checking" });
  const [attempt, setAttempt] = useState(retryFirst ? 1 : 0);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Só o primeiro pedido depois de "Tentar de novo" pede a tentativa na hora.
    let retry = attempt > 0;

    async function ask(): Promise<void> {
      try {
        const state = await wakeComputer(retry);
        if (stopped) return;
        retry = false;
        setPower(powerOf(state));
        if (state.state === "waking") timer = setTimeout(() => void ask(), ASK_WAKING_MS);
        else if (state.state === "waiting") timer = setTimeout(() => void ask(), ASK_WAITING_MS);
        else if (state.state === "running" && keepAwake) timer = setTimeout(() => void ask(), ASK_RUNNING_MS);
      } catch {
        if (stopped) return;
        // Sem resposta na primeira vez, a página da tela segue e diz o que há; no meio da espera, o estado conhecido fica.
        if (keepAwake) setPower((previous) => (previous.kind === "checking" ? { kind: "ready" } : previous));
        timer = setTimeout(() => void ask(), ASK_AFTER_ERROR_MS);
      }
    }
    void ask();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, keepAwake, attempt]);

  const retry = useCallback(() => {
    setPower({ kind: "waking" });
    setAttempt((value) => value + 1);
  }, []);

  return { power, retry };
}
