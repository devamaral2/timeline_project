"use client";

import type { ProjectDto } from "@repo/contracts";
import { ChevronDown } from "lucide-react";
import { useId, useRef, useState } from "react";
import { EditRow, editStyles as edit } from "@/components/edit/edit-parts";
import { ProjectMark } from "./project-line";
import { ProjectPickerDialog } from "./ProjectPickerDialog";

interface ProjectFieldProps {
  /** O projeto escolhido. Sem ele, o campo mostra só o nome do padrão, `diario`. */
  project: ProjectDto | undefined;
  onPick: (project: ProjectDto) => void;
}

/** O registro sem escolha nasce em `diario`. */
const DEFAULT_PROJECT_NAME = "diario";

/**
 * A linha "Projeto" dos formulários de tarefa e de artefato: a marca e o nome num campo que abre a escolha, com a
 * busca e a criação de um projeto novo (`ProjectPickerDialog`). A escolha só muda o rascunho; quem grava é o Salvar.
 * A marca é a que o servidor gravou no projeto: sem um projeto lido dele, não há marca para mostrar.
 */
export function ProjectField({ project, onPick }: ProjectFieldProps) {
  const [picking, setPicking] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  const name = project?.name ?? DEFAULT_PROJECT_NAME;

  return (
    <EditRow label="Projeto" htmlFor={id}>
      <div className={edit.rowControls}>
        <button
          ref={openerRef}
          id={id}
          type="button"
          className={edit.control}
          aria-haspopup="dialog"
          aria-expanded={picking}
          aria-label={`Projeto: ${name}. Trocar`}
          onClick={() => setPicking(true)}
        >
          {project ? <ProjectMark project={project} /> : null}
          <span className={edit.controlText}>{name}</span>
          <ChevronDown className={edit.icon} aria-hidden />
        </button>
      </div>
      {picking ? <ProjectPickerDialog onPick={onPick} onClose={() => setPicking(false)} /> : null}
    </EditRow>
  );
}
