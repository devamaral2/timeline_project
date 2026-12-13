import type { ProjectMark } from "./project-mark";

/**
 * A que projeto uma tarefa pertence (ADR 0022). Toda tarefa, de pessoa ou de agente, tem um; sem escolha, ela fica
 * no `diario`, o projeto padrao de cada usuario.
 */
export interface ProjectRef extends ProjectMark {
  id: string;
  name: string;
  /** O projeto padrao do usuario. Cada usuario tem um so, e o nome dele e sempre `diario`. */
  personal: boolean;
  /** A pessoa escolheu o glifo em uso (`glyph`); falso, ele e o automatico. */
  glyphChosen: boolean;
  /** Id da cor escolhida no catalogo; ausente, o matiz em uso (`hue`) e o automatico. */
  color?: string;
}

/** Campos editaveis de um projeto (`PATCH /api/projects/:id`). `null` em `glyph`/`color` volta ao automatico. */
export interface ProjectUpdate {
  description?: string;
  glyph?: string | null;
  color?: string | null;
}

/** O projeto como os detalhes dele mostram: a referencia, a descricao, a marca automatica e as datas. */
export interface ProjectDetails extends ProjectRef {
  /** Texto da pessoa; vazio enquanto ela nao escreve. */
  description: string;
  /** A marca que o projeto teria sem escolha nenhuma, para quem edita ver o "Automatico" antes de salvar. */
  automatic: ProjectMark;
  createdAt: Date;
  updatedAt: Date;
}
