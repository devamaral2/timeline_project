"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import styles from "./threads.module.css";

/**
 * A confirmacao de "Cancelar rotina" (tela "Cancelar a rotina" do canvas das threads minimalistas): uma folha no pe da tela
 * sobre o veu. Cancelar para o disparo e leva a thread a Finalizadas; as execucoes feitas continuam nela. Esc, o veu e "Manter
 * rotina" fecham sem fazer nada; com a gravacao em andamento nada fecha.
 */
export function CancelRoutineSheet({ busy, error, onConfirm, onClose }: { busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return createPortal(
    <div
      className={styles.sheetScrim}
      onClick={(click) => {
        if (click.target === click.currentTarget && !busy) onClose();
      }}
    >
      <section role="alertdialog" aria-modal="true" aria-labelledby="cancel-routine-title" className={styles.sheet}>
        <h2 id="cancel-routine-title" className={styles.sheetTitle}>Cancelar a rotina?</h2>
        <p className={styles.sheetText}>Ela não dispara mais e vai para Finalizadas. As execuções feitas continuam na thread.</p>
        {error ? <p role="alert" className={styles.sheetError}>{error}</p> : null}
        <div className={styles.sheetActions}>
          <button type="button" className={styles.sheetConfirm} disabled={busy} onClick={onConfirm}>{busy ? "Cancelando…" : "Cancelar rotina"}</button>
          <button type="button" className={styles.sheetKeep} disabled={busy} onClick={onClose}>Manter rotina</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
