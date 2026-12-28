"use client";

import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { ApiError } from "@/lib/api/authed-fetch";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "@/lib/machines/model-texts";
import { createLocalModelsPairing, installCommand, type LocalModelsPairing } from "@/lib/machines/pairing-client";
import { CommandBox } from "./command-box";
import styles from "./providers-screen.module.css";

type Pairing = { status: "loading" } | { status: "failed" } | { status: "expired" } | { status: "ready"; pairing: LocalModelsPairing; minutes: number };

/**
 * Pôr o programa dos modelos neste computador (ADR 0100): o comando com um código de uso único e a espera. Quem abre fecha a janela
 * quando o computador entra (`useComputers`).
 */
export function InstallDialog({ wanted, again, onExpired, onClose }: {
  /** O nome do modelo que baixa sozinho quando o computador entrar. */
  wanted: string | null;
  /** Já há computador ligado, e este pode ser um deles: aí nada novo entra na lista. */
  again: boolean;
  /** A sessão da pessoa acabou. */
  onExpired: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<Pairing>({ status: "loading" });

  const generate = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const pairing = await createLocalModelsPairing();
      setState({ status: "ready", pairing, minutes: Math.max(1, Math.round((Date.parse(pairing.expiresAt) - Date.now()) / 60_000)) });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setState({ status: "failed" });
    }
  }, [onExpired]);

  useEffect(() => {
    dialog.current?.focus();
    void generate();
  }, [generate]);

  const expiresAt = state.status === "ready" ? state.pairing.expiresAt : null;
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(() => setState({ status: "expired" }), Math.max(0, Date.parse(expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    // O Tab dá a volta dentro da janela.
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const edge = event.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement !== edge && document.activeElement !== dialog.current) return;
    event.preventDefault();
    (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
  }

  return (
    <div className={styles.overlay}>
      <div className={styles.veil} aria-hidden onClick={onClose} />
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} tabIndex={-1} className={`${styles.sheet} ${styles.installSheet}`} onKeyDown={onKeyDown}>
        <h2 id={`${id}-title`} className={styles.sheetTitle}>{TEXTS.installTitle}</h2>
        <p className={styles.sheetNote}>{TEXTS.installSteps}</p>
        {state.status === "ready" ? <CommandBox command={installCommand(window.location.origin, state.pairing)} label={TEXTS.installCopy} /> : null}
        {state.status === "loading" ? <p className={styles.help} role="status">{TEXTS.installLoading}</p> : null}
        {state.status === "failed" ? <p className={styles.error} role="alert">{TEXTS.installFailed}</p> : null}
        {state.status === "expired" ? <p className={styles.help} role="status">{TEXTS.installExpired}</p> : null}
        {state.status === "ready" ? <p className={styles.help}>{TEXTS.installCode(state.minutes)}</p> : null}
        <p className={styles.help}>{TEXTS.installSystems}</p>
        {state.status === "ready" ? (
          <p className={styles.installWaiting} role="status">
            {TEXTS.installWaiting}
            {wanted ? ` ${TEXTS.installFor(wanted)}` : ""}
            {again ? ` ${TEXTS.installAgain}` : ""}
          </p>
        ) : null}
        {state.status === "failed" || state.status === "expired" ? (
          <button type="button" className={styles.outline} onClick={() => void generate()}>{TEXTS.installRenew}</button>
        ) : null}
        <button type="button" className={styles.ghost} onClick={onClose}>{TEXTS.installClose}</button>
      </div>
    </div>
  );
}
