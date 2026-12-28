"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canOpenCandeia, OPEN_CANDEIA_HREF, OPEN_CANDEIA_POLL_MS, OPEN_CANDEIA_TEXTS as TEXTS, OPEN_CANDEIA_TRIES } from "@/lib/machines/open-candeia";

const noChange = () => () => undefined;

/**
 * "Abrir o Candeia" (ADR 0101), para quando nenhum computador está ligado. O navegador não conta se o link abriu algo: depois do clique
 * a lista é relida por meio minuto. `check` relê e diz se já há um computador ligado; quem usa tira o botão da tela quando houver.
 */
export function OpenCandeia({ check, className, noteClassName }: {
  check: () => Promise<boolean>;
  className?: string;
  noteClassName?: string;
}) {
  const shown = useSyncExternalStore(noChange, () => canOpenCandeia(navigator.userAgent), () => false);
  const [state, setState] = useState<"idle" | "waiting" | "failed">("idle");
  const timer = useRef<number>(undefined);
  const round = useRef(0);

  useEffect(() => () => {
    round.current += 1;
    window.clearTimeout(timer.current);
  }, []);

  if (!shown) return null;

  function wait() {
    const mine = ++round.current;
    window.clearTimeout(timer.current);
    setState("waiting");
    const next = (left: number) => {
      timer.current = window.setTimeout(async () => {
        const online = await check().catch(() => false);
        if (mine !== round.current) return;
        if (online) setState("idle");
        else if (left > 1) next(left - 1);
        else setState("failed");
      }, OPEN_CANDEIA_POLL_MS);
    };
    next(OPEN_CANDEIA_TRIES);
  }

  return (
    <>
      <a href={OPEN_CANDEIA_HREF} className={className} onClick={wait}>{TEXTS.open}</a>
      {state === "idle" ? null : <p className={noteClassName} role="status">{TEXTS[state]}</p>}
    </>
  );
}
