"use client";

import type { ProjectDto } from "@repo/contracts";
import Link from "next/link";
import { projectDetailHref } from "@/lib/projects/project-origin";
import { useReadOnly } from "@/lib/session/read-only-store";
import { ProjectLine } from "./project-line";
import styles from "./project-line.module.css";

/**
 * A linha do projeto nos detalhes de uma tarefa ou de um artefato: uma das portas para os detalhes do projeto (a outra é "Projetos", em Configurações).
 * `from` é o caminho da tela de onde se sai. Para o visitante do link da agenda, que não lê projetos, fica só a linha.
 */
export function ProjectDetailLink({ userId, project, from }: { userId: string; project: ProjectDto; from: string }) {
  const readOnly = useReadOnly();
  if (readOnly) return <ProjectLine project={project} />;
  return (
    <Link href={projectDetailHref(userId, project.id, from)} className={styles.link} aria-label={`Abrir o projeto ${project.name}`}>
      <ProjectLine project={project} />
    </Link>
  );
}
