import type { ProjectDto } from "@repo/contracts";
import { projectGlyphOf, projectHueOf } from "@repo/theme";
import type { CSSProperties } from "react";
import { projectMarkStyle } from "@/lib/projects/project-mark";
import styles from "./project-line.module.css";

/**
 * A marca do projeto: o glifo em traço puro na cor dele, sem caixa nem borda. A cor e o glifo vêm da escolha do
 * usuário ou, quando ausente, do nome pela regra de `@repo/theme`, compartilhada com o Android (`diario` nasce
 * neutro em `wave`). `labelled` serve para a marca sozinha, sem o nome ao lado: ela passa a ter o nome do projeto
 * como nome acessível. `size` permite ajustar o tamanho do glifo (padrão 16 px).
 */
export function ProjectMark({ project, labelled = false, size }: { project: ProjectDto; labelled?: boolean; size?: number }) {
  const glyph = projectGlyphOf(project);
  const neutral = projectHueOf(project) === null;
  const markSize = size ?? 16;
  const baseStyle = projectMarkStyle(project);
  const style: CSSProperties | undefined = size
    ? { ...baseStyle, "--project-mark-size": `${size}px` } as CSSProperties
    : baseStyle;
  return (
    <span
      className={styles.mark}
      style={style}
      data-project-mark
      data-project-glyph={glyph.id}
      data-personal={project.personal ? "true" : "false"}
      data-neutral={neutral ? "true" : "false"}
      {...(labelled ? { role: "img", "aria-label": project.name } : { "aria-hidden": true })}
    >
      <svg
        className={styles.glyph}
        width={markSize}
        height={markSize}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {glyph.paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </span>
  );
}

/**
 * O nome e a marca do projeto, lado a lado, com a marca à direita: os detalhes da tarefa. Com `markFirst` (a lista da
 * escolha de projeto, alinhada à esquerda) a marca abre a linha. A linha das listas de tarefas usa só a marca.
 */
export function ProjectLine({ project, markFirst = false }: { project: ProjectDto; markFirst?: boolean }) {
  const mark = <ProjectMark project={project} />;
  return (
    <span className={styles.line} data-project-line>
      {markFirst ? mark : null}
      <span className={styles.name}>{project.name}</span>
      {markFirst ? null : mark}
    </span>
  );
}
