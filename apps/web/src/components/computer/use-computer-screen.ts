"use client";

import { COMPUTER_SCREEN_PATH, type ComputerScreenState, SCREEN_PROTOCOL, SCREEN_TICKET_PROTOCOL_PREFIX } from "@repo/contracts/computer-screen";
import { type RefObject, useEffect, useState } from "react";
import { createComputerScreenTicket, getComputerScreenState } from "@/lib/api/computer";
import { type ControlView, ScreenControlSession } from "./screen-control";

export type ScreenView =
  | { kind: "connecting" }
  | { kind: "connected" }
  /** A tela estava ou devia estar aberta e a ligação caiu; a página tenta de novo. */
  | { kind: "lost" }
  | { kind: "offline" }
  | { kind: "starting" }
  | { kind: "unavailable"; reason: NonNullable<ComputerScreenState["reason"]> };

/** Esperas entre tentativas, em milissegundos. */
const RETRY_LOST_MS = [1000, 2000, 4000, 8000, 10_000];
const RETRY_STARTING_MS = 1000;
const RETRY_UNAVAILABLE_MS = 10_000;

/**
 * Mantém a tela do computador ligada dentro de `target` (ADR 0065). Ela nasce só para ver; a pessoa assume e devolve o controle
 * (#438). Cada tentativa pergunta como o computador está, pede um bilhete novo e abre o WebSocket; o bilhete vai no subprotocolo,
 * nunca no endereço.
 */
export function useComputerScreen(target: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [view, setView] = useState<ScreenView>({ kind: "connecting" });
  const [control, setControl] = useState<ControlView>({ state: "viewing" });
  // Vive enquanto a página vive: guarda o passe entre uma ligação e outra.
  const [session] = useState(() => new ScreenControlSession(setControl));

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let attempt = 0;
    // Cada tentativa tem a sua vez: a resposta de uma antiga não mexe na tela.
    let turn = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let close: (() => void) | undefined;

    const release = () => {
      turn += 1;
      clearTimeout(timer);
      close?.();
      close = undefined;
    };

    const later = (milliseconds: number) => {
      timer = setTimeout(() => void connect(), milliseconds);
    };

    const lost = () => {
      release();
      if (!navigator.onLine) return setView({ kind: "offline" });
      setView({ kind: "lost" });
      later(RETRY_LOST_MS[Math.min(attempt, RETRY_LOST_MS.length - 1)]!);
      attempt += 1;
    };

    async function connect(): Promise<void> {
      release();
      const mine = turn;
      const current = () => !stopped && mine === turn;
      if (!navigator.onLine) return setView({ kind: "offline" });
      try {
        const state = await getComputerScreenState();
        if (!current()) return;
        if (state.state === "starting") {
          setView({ kind: "starting" });
          return later(RETRY_STARTING_MS);
        }
        if (state.state === "unavailable") {
          const reason = state.reason ?? "unreachable";
          setView({ kind: "unavailable", reason });
          // Sem configuração não há o que esperar; nos outros casos o computador pode voltar.
          if (reason !== "not_configured") later(RETRY_UNAVAILABLE_MS);
          return;
        }
        // Quem reconecta continua lendo que a conexão caiu, até a tela voltar.
        setView((previous) => (previous.kind === "lost" ? previous : { kind: "connecting" }));
        const { default: RFB } = await import("@novnc/novnc");
        const { ticket } = await createComputerScreenTicket();
        if (!current() || !target.current) return;
        const scheme = window.location.protocol === "https:" ? "wss" : "ws";
        const socket = session.open(`${scheme}://${window.location.host}${COMPUTER_SCREEN_PATH}`, [SCREEN_PROTOCOL, `${SCREEN_TICKET_PROTOCOL_PREFIX}${ticket}`]);
        const screen = new RFB(target.current, socket, { shared: true });
        session.attach(screen);
        screen.scaleViewport = true;
        screen.background = "transparent";
        screen.addEventListener("connect", () => {
          if (!current()) return;
          attempt = 0;
          setView({ kind: "connected" });
        });
        screen.addEventListener("disconnect", () => {
          if (!current()) return;
          close = undefined;
          lost();
        });
        close = () => screen.disconnect();
      } catch {
        if (current()) lost();
      }
    }

    const offline = () => {
      release();
      setView({ kind: "offline" });
    };
    const online = () => {
      attempt = 0;
      setView({ kind: "lost" });
      void connect();
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    void connect();

    return () => {
      stopped = true;
      release();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [enabled, target, session]);

  return { view, control, take: () => session.take(), release: () => session.release() };
}
