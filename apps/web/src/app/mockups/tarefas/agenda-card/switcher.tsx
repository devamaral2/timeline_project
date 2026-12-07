"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";
import styles from "./switcher.module.css";

export interface PrototypeVariant {
  key: string;
  label: string;
}

/** Barra flutuante do protótipo: setas e ←/→ trocam o `?variant=` da URL. */
export function PrototypeSwitcher({ variants, current }: { variants: PrototypeVariant[]; current: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const index = Math.max(0, variants.findIndex((variant) => variant.key === current));

  const go = useCallback(
    (delta: number) => {
      const next = variants[(index + delta + variants.length) % variants.length];
      router.replace(`${pathname}?variant=${next.key}`, { scroll: false });
    },
    [index, pathname, router, variants],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  return (
    <nav className={styles.bar} aria-label="Variantes do protótipo">
      <button type="button" onClick={() => go(-1)} aria-label="Variante anterior">
        ←
      </button>
      <span className={styles.label}>
        {variants[index]?.key} · {variants[index]?.label}
      </span>
      <button type="button" onClick={() => go(1)} aria-label="Próxima variante">
        →
      </button>
    </nav>
  );
}
