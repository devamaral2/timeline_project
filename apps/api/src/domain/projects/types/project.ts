import type { ProjectColor, ProjectGlyph } from "../../sets";

/**
 * A que projeto uma tarefa pertence (ADR 0022). Toda tarefa, de pessoa ou de agente, tem um; sem escolha, ela fica
 * no `diario`, o projeto padrao de cada usuario.
 */
export interface ProjectRef {
  id: string;
  name: string;
  /** O projeto padrao do usuario. Cada usuario tem um so, e o nome dele e sempre `diario`. */
  personal: boolean;
  /** Glifo escolhido pelo usuario; ausente segue a regra automatica pelo nome. */
  glyph?: ProjectGlyph;
  /** Cor escolhida pelo usuario; ausente segue a regra automatica pelo nome (neutro no `diario`). */
  color?: ProjectColor;
}

/** Campos editaveis de um projeto (`PATCH /api/projects/:id`). `null` em `glyph`/`color` limpa a escolha. */
export interface ProjectUpdate {
  description?: string;
  glyph?: ProjectGlyph | null;
  color?: ProjectColor | null;
}

/** O projeto como os detalhes dele mostram: a referencia, a descricao e as datas. */
export interface ProjectDetails extends ProjectRef {
  /** Texto da pessoa; vazio enquanto ela nao escreve. */
  description: string;
  createdAt: Date;
  updatedAt: Date;
}
