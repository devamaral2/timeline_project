import type { CSSProperties, ReactNode } from "react";
import styles from "./type-capsule.module.css";

export interface TypeCapsuleProps {
  /**
   * O matiz oklch do tipo. `null` desenha a cápsula neutra (tipo que o app ainda
   * não conhece): o item continua legível em vez de sumir da lista.
   */
  hue: number | null;
  /** O nome do tipo, para leitores de tela: a cápsula é o único lugar onde ele aparece na linha. */
  label: string;
  children: ReactNode;
  className?: string;
}

/**
 * A cápsula de tipo dos artefatos: 20×20, raio 5, sem fundo, com um fio na cor
 * do tipo a 50% no Névoa e no Preto e a 45% no Noite — só o desenho de dentro
 * e o matiz mudam. O nome vai para o leitor de tela, que não vê a cor.
 */
export function TypeCapsule({ hue, label, children, className }: TypeCapsuleProps) {
  return (
    <span
      className={className ?? styles.capsule}
      role="img"
      aria-label={label}
      data-neutral={hue === null || undefined}
      style={hue === null ? undefined : ({ "--k-hue": hue } as CSSProperties)}
    >
      <span className={styles.glyph} aria-hidden>
        {children}
      </span>
    </span>
  );
}
