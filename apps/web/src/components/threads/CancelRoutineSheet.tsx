"use client";

import { type KeyboardEvent, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import styles from "./threads.module.css";

/**
 * A confirmacao de "Cancelar rotina" (tela "Cancelar a rotina" do canvas das threads minimalistas): uma folha no pe da tela
 * sobre o veu. Cancelar para o disparo e leva a thread a Finalizadas; as execucoes feitas continuam nela. Esc, o veu e "Manter
 * rotina" fecham sem fazer nada; com a gravacao em andamento nada fecha. O foco entra na folha ao abrir (em "Manter rotina", a
 * escolha que nao destroi), Tab da a volta dentro dela e, ao fechar, o foco volta para quem a abriu.
 */
export function CancelRoutineSheet({ busy, error, onConfirm, onClose }: { busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  const sheet = useRef<HTMLElement>(null);
  const keep = useRef<HTMLButtonElement>(null);

  // O foco entra na folha e, ao sair, volta para o botao que a abriu.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    keep.current?.focus();
    return () => opener?.focus();
  }, []);
  // Gravando, os botoes se desativam e o foco cairia no corpo da pagina: ele fica na folha.
  useEffect(() => {
    if (busy) sheet.current?.focus();
  }, [busy]);

  /** Tab e Shift+Tab dao a volta dentro da folha; sem nenhum botao ativo o foco fica na propria folha. */
  function onTab(key: KeyboardEvent<HTMLElement>) {
    if (key.key !== "Tab") return;
    const stops = [...(sheet.current?.querySelectorAll<HTMLElement>("button") ?? [])].filter((stop) => !stop.hasAttribute("disabled"));
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) {
      key.preventDefault();
      sheet.current?.focus();
    } else if (key.shiftKey && (document.activeElement === first || document.activeElement === sheet.current)) {
      key.preventDefault();
      last.focus();
    } else if (!key.shiftKey && document.activeElement === last) {
      key.preventDefault();
      first.focus();
    }
  }

  useEffect(() => {
    function onKey(press: globalThis.KeyboardEvent) {
      if (press.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: o clique no fundo fecha; pelo teclado, o Esc fecha (o efeito acima).
    <div
      className={styles.sheetScrim}
      onClick={(click) => {
        if (click.target === click.currentTarget && !busy) onClose();
      }}
    >
      <section ref={sheet} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="cancel-routine-title" className={styles.sheet} onKeyDown={onTab}>
        <h2 id="cancel-routine-title" className={styles.sheetTitle}>Cancelar a rotina?</h2>
        <p className={styles.sheetText}>Ela não dispara mais e vai para Finalizadas. As execuções feitas continuam na thread.</p>
        {error ? <p role="alert" className={styles.sheetError}>{error}</p> : null}
        <div className={styles.sheetActions}>
          <button type="button" className={styles.sheetConfirm} disabled={busy} onClick={onConfirm}>{busy ? "Cancelando…" : "Cancelar rotina"}</button>
          <button ref={keep} type="button" className={styles.sheetKeep} disabled={busy} onClick={onClose}>Manter rotina</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
