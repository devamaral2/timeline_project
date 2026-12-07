"use client";

import type { ProjectDto } from "@repo/contracts";
import { ChevronDown } from "lucide-react";
import { useId, useRef, useState } from "react";
import { EditRow, editStyles as edit } from "@/components/edit/edit-parts";
import { ProjectMark } from "./project-line";
import { ProjectPickerDialog } from "./ProjectPickerDialog";

interface ProjectFieldProps {
  /** O projeto escolhido. Sem ele, o campo mostra `diario`, o padrão. */
  project: ProjectDto | undefined;
  onPick: (project: ProjectDto) => void;
}

/** O que o campo mostra enquanto ninguém escolheu: o registro nasce em `diario`. A marca só depende do nome. */
const DEFAULT_PROJECT: ProjectDto = { id: "", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };

/**
 * A linha "Projeto" dos formulários de tarefa e de artefato: a marca e o nome num campo que abre a escolha, com a
 * busca e a criação de um projeto novo (`ProjectPickerDialog`). A escolha só muda o rascunho; quem grava é o Salvar.
 */
export function ProjectField({ project = DEFAULT_PROJECT, onPick }: ProjectFieldProps) {
  const [picking, setPicking] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const id = useId();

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
          aria-label={`Projeto: ${project.name}. Trocar`}
          onClick={() => setPicking(true)}
        >
          <ProjectMark project={project} />
          <span className={edit.controlText}>{project.name}</span>
          <ChevronDown className={edit.icon} aria-hidden />
        </button>
      </div>
      {picking ? <ProjectPickerDialog onPick={onPick} onClose={() => setPicking(false)} /> : null}
    </EditRow>
  );
}
