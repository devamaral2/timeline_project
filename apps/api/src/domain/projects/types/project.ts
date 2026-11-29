/**
 * A que projeto uma tarefa pertence (ADR 0022). Toda tarefa, de pessoa ou de agente, tem um; sem escolha, ela fica
 * no `diario`, o projeto padrao de cada usuario.
 */
export interface ProjectRef {
  id: string;
  name: string;
  /** O projeto padrao do usuario. Cada usuario tem um so, e o nome dele e sempre `diario`. */
  personal: boolean;
}

/** O projeto como os detalhes dele mostram: a referencia, a descricao e as datas. */
export interface ProjectDetails extends ProjectRef {
  /** Texto da pessoa; vazio enquanto ela nao escreve. */
  description: string;
  createdAt: Date;
  updatedAt: Date;
}
