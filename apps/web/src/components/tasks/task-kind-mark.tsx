import type { HumanTaskKind, TaskKind } from "@repo/contracts";
import type { AgentKind } from "@/lib/tasks/agent-card";
import { TypeIconPaths, typeIconNodes } from "@/components/ui/type-icons";
import { taskKindCode, taskKindName } from "@/lib/tasks/task-facets";
import styles from "./task-glyphs.module.css";

const humanKinds: readonly HumanTaskKind[] = ["common", "meal", "sleep", "training"];

/**
 * O desenho de cada tipo, copiado do quadro Tipos do canvas (traco 2, cantos redondos). Refeicao, sono e treino vem de
 * `components/ui/type-icons.tsx`, os mesmos desenhos dos artefatos desses tipos.
 */
function KindPaths({ kind }: { kind: TaskKind | AgentKind }) {
  switch (kind) {
    case "common":
      return (
        <>
          <path d="M8 2v4" />
          <path d="M16 2v4" />
          <rect width="18" height="18" x="3" y="4" rx="2" />
          <path d="M3 10h18" />
          <path d="m9 16 2 2 4-4" />
        </>
      );
    case "meal":
      return <TypeIconPaths node={typeIconNodes.plate} />;
    case "sleep":
      return <TypeIconPaths node={typeIconNodes.moonStar} />;
    case "training":
      return <TypeIconPaths node={typeIconNodes.barbell} />;
    case "chat":
      return (
        <>
          <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
          <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
        </>
      );
    case "cron":
      return (
        <>
          <line x1="10" x2="14" y1="2" y2="2" />
          <line x1="12" x2="15" y1="14" y2="11" />
          <circle cx="12" cy="14" r="8" />
        </>
      );
  }
}

/**
 * O ícone do tipo com o código escrito em mono ao lado. O código é o que o
 * leitor de tela anuncia; o ícone é decorativo. O tipo de pessoa leva a cor do
 * tipo (Padrão, Refeição, Sono e Treino), como a cápsula dos artefatos.
 *
 * `showCode={false}` é o modo das linhas da Agenda, de Tarefas e de Artefatos:
 * só o desenho, com o nome do tipo no lugar do código (a cápsula guarda o
 * nome acessível). O tipo de agente segue o mesmo desenho do de pessoa:
 * neutro, sem cor e sem moldura, a não ser com `tone="brand"` (o detalhe).
 */
export function TaskKindMark({ kind, size = 14, className, showCode = true, tone }: {
  kind: TaskKind | AgentKind;
  size?: number;
  className?: string;
  showCode?: boolean;
  /**
   * `"brand"`: o desenho do tipo de agente no contorno verde da marca (`--brand`), sem borda e sem fundo. É o das
   * telas de detalhe (pedidos, vínculos, topo). Só vale para tipo de agente: o de pessoa segue na cor do tipo.
   */
  tone?: "brand";
}) {
  const actor = humanKinds.includes(kind as HumanTaskKind) ? "human" : "agent";
  const dataTone = tone === "brand" && actor === "agent" ? "brand" : undefined;
  const icon = (
    <svg
      width={showCode ? size : undefined}
      height={showCode ? size : undefined}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={styles.kindIcon}
    >
      <KindPaths kind={kind} />
    </svg>
  );

  if (!showCode) {
    return (
      <span className={className ?? styles.kindIconOnly} role="img" aria-label={taskKindName(kind)} data-kind={kind} data-actor={actor} data-tone={dataTone}>
        {icon}
      </span>
    );
  }

  return (
    <span className={className ?? styles.kindMark} data-kind={kind} data-actor={actor} data-tone={dataTone}>
      {icon}
      <span className={styles.code}>{taskKindCode(kind)}</span>
    </span>
  );
}
