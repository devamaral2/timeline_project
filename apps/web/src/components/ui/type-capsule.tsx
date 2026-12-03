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
 * A cápsula de tipo das linhas: 20×20, raio 5, fundo e borda na cor do tipo a
 * 14% e 24%. É a mesma na Agenda, na lista de Tarefas e em Artefatos — só o
 * desenho de dentro muda. O nome vai para o leitor de tela, que não vê a cor.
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
