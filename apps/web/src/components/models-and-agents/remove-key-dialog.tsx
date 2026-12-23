"use client";

import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import { MODELS_TEXTS as TEXTS } from "@/lib/models-and-agents/texts";
import styles from "./models-screen.module.css";

/** A confirmação de remover uma chave: folha no celular, caixa no meio da tela larga. O foco começa em "Cancelar". */
export function RemoveKeyDialog({ of, busy, failed, onConfirm, onCancel }: {
  of: string;
  busy: boolean;
  failed: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!busy) onCancel();
      return;
    }
    // Duas paradas só: o Tab fica entre elas.
    if (event.key === "Tab") {
      event.preventDefault();
      (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
    }
  }

  return (
    <div className={styles.overlay}>
      <div className={styles.veil} aria-hidden onClick={busy ? undefined : onCancel} />
      <div role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-note`} tabIndex={-1} className={styles.sheet} onKeyDown={onKeyDown}>
        <h2 id={`${id}-title`} className={styles.sheetTitle}>{TEXTS.removeQuestion(of)}</h2>
        <p id={`${id}-note`} className={styles.sheetNote}>{TEXTS.removeNote}</p>
        {failed ? <p className={styles.error} role="alert">{TEXTS.removeFailed}</p> : null}
        <button ref={confirm} type="button" className={styles.destructive} aria-disabled={busy || undefined} onClick={busy ? undefined : onConfirm}>
          {busy ? TEXTS.removing : TEXTS.confirmRemove}
        </button>
        <button ref={cancel} type="button" className={styles.ghost} aria-disabled={busy || undefined} onClick={busy ? undefined : onCancel}>
          {TEXTS.cancel}
        </button>
      </div>
    </div>
  );
}
