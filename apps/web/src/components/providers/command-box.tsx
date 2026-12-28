"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { MACHINE_TEXTS } from "@/lib/machines/texts";
import styles from "./providers-screen.module.css";

/** O comando para a pessoa rodar no terminal, com o botão de copiar. `label` troca o nome do botão quando o comando é longo ou secreto. */
export function CommandBox({ command, label = MACHINE_TEXTS.copyLabel(command) }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.command}>
      <code className={styles.commandText}>{command}</code>
      <button
        type="button"
        className={styles.copy}
        aria-label={label}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => undefined);
        }}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span className={styles.srOnly} role="status">{copied ? MACHINE_TEXTS.copied : ""}</span>
      </button>
    </div>
  );
}
