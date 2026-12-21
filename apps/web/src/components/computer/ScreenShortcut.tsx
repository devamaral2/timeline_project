"use client";

import { Monitor } from "lucide-react";
import Link from "next/link";
import { COMPUTER_TEXTS } from "@/lib/computer/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./computer.module.css";

/** O atalho da conversa para a tela, enquanto a execucao que a usa ainda roda. */
export function ScreenShortcut({ userId, waiting }: { userId: string; waiting?: boolean | undefined }) {
  // O visitante do link da agenda não tem computador para ver.
  if (useReadOnly()) return null;
  return (
    <Link href={`/${userId}/computador`} className={styles.shortcut}>
      <Monitor width={16} height={16} aria-hidden />
      {waiting ? COMPUTER_TEXTS.shortcutWaiting : COMPUTER_TEXTS.shortcut}
    </Link>
  );
}
