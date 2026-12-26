"use client";

import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import styles from "./providers-screen.module.css";

export interface ConfirmRemoveTexts {
  title: string;
  note: string;
  confirm: string;
  busy: string;
  failed: string;
  cancel: string;
}

/** A confirmação de remover algo: folha no celular, caixa no meio da tela larga. O foco começa em "Cancelar". */
export function ConfirmRemoveDialog({ texts, busy, failed, onConfirm, onCancel }: {
  texts: ConfirmRemoveTexts;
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
        <h2 id={`${id}-title`} className={styles.sheetTitle}>{texts.title}</h2>
        <p id={`${id}-note`} className={styles.sheetNote}>{texts.note}</p>
        {failed ? <p className={styles.error} role="alert">{texts.failed}</p> : null}
        <button ref={confirm} type="button" className={styles.destructive} aria-disabled={busy || undefined} onClick={busy ? undefined : onConfirm}>
          {busy ? texts.busy : texts.confirm}
        </button>
        <button ref={cancel} type="button" className={styles.ghost} aria-disabled={busy || undefined} onClick={busy ? undefined : onCancel}>
          {texts.cancel}
        </button>
      </div>
    </div>
  );
}
