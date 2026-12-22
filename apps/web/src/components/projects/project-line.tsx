"use client";

import type { ProjectDto, ProjectMarkCatalogDto } from "@repo/contracts";
import type { CSSProperties } from "react";
import { glyphFrame } from "@/lib/projects/glyph-frame";
import { useProjectMarkCatalog } from "@/lib/projects/mark-catalog";
import { projectMarkStyle } from "@/lib/projects/project-mark";
import styles from "./project-line.module.css";

/**
 * Um glifo do catálogo desenhado: só o traço, na cor de quem o contém, centrado e no mesmo tamanho dos outros. Lado e
 * traço vão também no estilo inline, que vence o `.shell svg` (20 px e traço 1,65) em qualquer uso do glifo.
 */
export function GlyphDrawing({ catalog, paths, size, className }: {
  catalog: ProjectMarkCatalogDto;
  paths: string[];
  size: number;
  className?: string;
}) {
  const frame = glyphFrame(paths, size, catalog.grid);
  return (
    <svg
      className={className ? `${styles.glyph} ${className}` : styles.glyph}
      width={size}
      height={size}
      viewBox={`${frame.minX} ${frame.minY} ${frame.side} ${frame.side}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={frame.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ width: size, height: size, strokeWidth: frame.strokeWidth }}
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/**
 * A marca do projeto: o glifo em traço puro na cor dele, sem caixa nem borda. O glifo e o matiz são os que vêm no
 * projeto (a marca em uso, que o servidor resolve) e o desenho vem do catálogo; sem ele, ou diante de um glifo que ele
 * não tem, o espaço fica reservado e vazio. `labelled` serve para a marca sozinha, sem o nome ao lado: ela passa a ter
 * o nome do projeto como nome acessível. `size` permite ajustar o tamanho do glifo (padrão 16 px).
 */
export function ProjectMark({ project, labelled = false, size }: { project: ProjectDto; labelled?: boolean; size?: number }) {
  const catalog = useProjectMarkCatalog(project.glyph);
  const glyph = catalog?.glyphs.find((item) => item.id === project.glyph);
  const baseStyle = projectMarkStyle(project);
  const style: CSSProperties = size
    ? { ...baseStyle, "--project-mark-size": `${size}px` } as CSSProperties
    : baseStyle;
  return (
    <span
      className={styles.mark}
      style={style}
      data-project-mark
      data-project-glyph={project.glyph}
      data-personal={project.personal ? "true" : "false"}
      data-neutral={project.hue === null ? "true" : "false"}
      {...(labelled ? { role: "img", "aria-label": project.name } : { "aria-hidden": true })}
    >
      {catalog && glyph ? (
        <GlyphDrawing catalog={catalog} paths={glyph.paths} size={size ?? 16} />
      ) : null}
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
