import type { TaskSituation } from "@repo/contracts";
import type { ReactNode } from "react";
import styles from "./task-glyphs.module.css";

/** As três situações do pedido de agente que terminou, na ordem em que o menu as mostra. */
export const TASK_SITUATIONS: readonly TaskSituation[] = ["to_review", "reviewed", "bookmarked"];

export const situationNames: Record<TaskSituation, string> = {
  to_review: "Para revisar",
  reviewed: "Revisada",
  bookmarked: "Guardada",
};

/** As três situações como opções de escolha: o glifo e o nome. */
export function situationOptions(): { value: TaskSituation; label: string; icon: ReactNode }[] {
  return TASK_SITUATIONS.map((value) => ({ value, label: situationNames[value], icon: <TaskSituationGlyph situation={value} size={18} /> }));
}

/**
 * O glifo da situação, no desenho do canvas: Para revisar é o círculo vazio de "A fazer" (cor apagada), Revisada é um
 * círculo com dois vistos (sucesso) e Guardada, um marcador (informação). Sem moldura: a cor sai do `data-situation`.
 * `decorative` esconde o glifo dos leitores de tela, para quando o botão em volta já tem o nome.
 */
export function TaskSituationGlyph({ situation, size = 22, className, decorative = false }: { situation: TaskSituation; size?: number; className?: string; decorative?: boolean }) {
  return (
    <svg
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : situationNames[situation]}
      aria-hidden={decorative || undefined}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-situation={situation}
      className={className ?? styles.situationGlyph}
    >
      {situation === "bookmarked" ? (
        <path d="m18 20.5-6-3.8-6 3.8V5.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2Z" />
      ) : (
        <circle cx="12" cy="12" r="9" />
      )}
      {situation === "reviewed" ? <path d="m6.6 12.4 2.2 2.2 4.4-4.7M12.3 14.6l4.5-4.8" /> : null}
    </svg>
  );
}
