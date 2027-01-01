import type { DataOrigin } from "../data-origin";
import type { ArtifactDto, ArtifactType } from "../artifacts/artifact.dto";
import type { RecurrenceRule } from "../recurrences/recurrence-rule";
import type { TaskActor, TaskArtifactRelation, TaskKind, TaskPriority, TaskStatus } from "./task-types";
import type { NotificationOffsetMinutes } from "./notification-offset-minutes";

/**
 * A marca de um projeto: o glifo, pelo id no catalogo (`ProjectMarkCatalogDto`), e o matiz OKLCH (0 a 359), `null` na
 * marca neutra.
 */
export interface ProjectMarkDto {
  glyph: string;
  hue: number | null;
}

/**
 * O projeto a que uma tarefa pertence. Sem escolha, e o `diario`, o projeto padrao do usuario. `glyph` e `hue` sao a
 * marca em uso, que o servidor resolve e grava (ADR 0034).
 */
export interface ProjectDto extends ProjectMarkDto {
  id: string;
  name: string;
  /** O projeto padrao: cada usuario tem um so, e o nome dele e `diario`. */
  personal: boolean;
  /** A pessoa escolheu o glifo em uso; falso, ele e o automatico. */
  glyphChosen: boolean;
  /** Id, no catalogo, da cor escolhida; ausente, o matiz em uso e o automatico. */
  color?: string;
}

/** O projeto com a descricao e as datas: a resposta de `PATCH /api/projects/:projectId`. */
export interface ProjectInfoDto extends ProjectDto {
  /** Vazia enquanto a pessoa nao escreve. */
  description: string;
  /** O repositorio do GitHub do projeto, `dono/nome`; `null` sem um. Nao diz o que o agente pode fazer nele (ADR 0095). */
  repository: string | null;
  /** A marca que o projeto teria sem escolha nenhuma. */
  automatic: ProjectMarkDto;
  createdAt: string;
  updatedAt: string;
}

/** Um computador da pessoa em que o projeto tem uma pasta (ADR 0103). O caminho dela o servidor nao sabe (ADR 0102). */
export interface ProjectComputerDto {
  id: string;
  name: string;
}

/** Um projeto em `GET /api/projects`: o que a tela "Projetos" mostra de cada um. */
export interface ProjectSummaryDto extends ProjectDto {
  description: string;
  repository: string | null;
  computers: ProjectComputerDto[];
}

/**
 * `GET /api/projects/:projectId`: os detalhes do projeto. De cada lista vem o comeco, do mexido mais recentemente para o mais
 * antigo (10, ou o que `taskLimit` e `artifactLimit` pedirem), e `total`, quantos sao ao todo.
 */
export interface ProjectDetailDto extends ProjectInfoDto {
  computers: ProjectComputerDto[];
  tasks: { items: TaskCardDto[]; total: number };
  artifacts: { items: ArtifactDto[]; total: number };
}

/** A serie de que a tarefa e uma ocorrencia. */
export interface TaskRecurrenceDto {
  id: string;
  /** O dia civil da ocorrencia, `YYYY-MM-DD`. */
  occurrenceOn: string;
  /** Alguem editou esta ocorrencia: ela deixou de acompanhar a serie. */
  detached: boolean;
  rule: RecurrenceRule;
}

/**
 * O cartao da agenda e da lista de tarefas: as duas telas usam o mesmo. Todo
 * campo e o dado como esta gravado; rotulos ("Hoje", "ha 12 min", "atrasado")
 * sao calculados na tela.
 */
export interface TaskCardDto {
  id: string;
  actor: TaskActor;
  kind: TaskKind;
  /** Ausente na tarefa de referencia, que so marca um horario. */
  status?: TaskStatus;
  priority: TaskPriority;
  name: string;
  description: string;
  /** O projeto da tarefa: toda tarefa tem um. */
  project: ProjectDto;
  /** Onde acontece, como o texto que o Google Maps entende. Ausente sem local: so existe quando alguem o informou. */
  location?: string;
  /** Inicio planejado. A meia-noite local significa "o dia, sem hora". */
  startedAt?: string;
  /** Fim planejado: o fim do bloco ou, na tarefa longa, o prazo. */
  estimatedFinishAt?: string;
  /** Conclusao real. */
  finishedAt?: string;
  /** Tarefa longa: fica fora da agenda. */
  longRunning: boolean;
  notifyOffsetsMinutes: NotificationOffsetMinutes[];
  tags: string[];
  /** Os tipos dos artefatos da tarefa, na ordem em que aparecem. */
  artifactTypes: ArtifactType[];
  /** A tarefa principal desta, quando ela e subtarefa. Cada tarefa tem no maximo uma. */
  parentTaskId?: string;
  recurrence?: TaskRecurrenceDto;
  /** Para o `PATCH` direto da lista (`expectedRevision`), sem ler o detalhe antes. */
  revision: number;
  /** Quando a tarefa foi criada (ISO 8601). */
  createdAt: string;
  /** A ultima gravacao da tarefa (ISO 8601). Igual a `createdAt` enquanto ninguem a editou. */
  updatedAt: string;
  /** A execucao de agente que criou a tarefa. Ausente no que uma pessoa ou o servidor criou. */
  createdByRunId?: string;
  /** De onde veio o conteudo (ADR 0082): a pessoa, o modelo ou o modelo depois de ler algo de fora (`tool`). */
  origin?: DataOrigin;
}

export interface TaskArtifactDto {
  relation: TaskArtifactRelation;
  /** O vinculo veio da serie, e nao de uma edicao desta ocorrencia. */
  fromRecurrence: boolean;
  artifact: ArtifactDto;
}

export interface TaskDto extends TaskCardDto {
  /** Os artefatos da tarefa, na ordem em que aparecem. */
  artifacts: TaskArtifactDto[];
  /** As subtarefas desta. */
  subtaskIds: string[];
}

export interface AgendaPageDto {
  items: TaskCardDto[];
  nextCursor?: string;
}
