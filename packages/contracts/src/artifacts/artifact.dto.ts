import type { ModelSelection } from "../agent/model.dto";
import type { DataOrigin } from "../data-origin";
import type { ProjectDto } from "../tasks/task.dto";
import type { TaskActor, TaskArtifactRelation, TaskKind } from "../tasks/task-types";
import type { ArtifactView } from "./artifact-view";
import type { CustomArtifactData, CustomArtifactTypeRef } from "./custom-artifact";
import type { AgentFileData } from "./types/agent-file-data";
import type { FoodData } from "./types/food-data";
import type { SleepData, SleepPreviousNight } from "./types/sleep-data";
import type { SavedContentData } from "./types/saved-content-data";
import type { TextData } from "./types/text-data";
import type { TrainingData } from "./types/training-data";
import type { WorkoutData } from "./types/workout-data";
import type { FreeTrainingData, TreadmillData, WalkingRunningData } from "./types/workout-session-data";

export type ArtifactType =
  | "text"
  | "news"
  | "email_summary"
  | "whatsapp_summary"
  | "youtube_transcript"
  | "web_page"
  | "food"
  | "sleep"
  | "training"
  | "workout"
  | "walking_running"
  | "treadmill"
  | "free_training"
  | "custom"
  | "skill"
  | "agent"
  | "router";

/** O provedor e o modelo de IA que escreveram um artefato. */
export type ArtifactModelDto = Pick<ModelSelection, "provider" | "model">;

/** Uma tarefa em que o artefato aparece, com o necessario para listar. */
export interface ArtifactTaskLinkDto {
  taskId: string;
  relation: TaskArtifactRelation;
  name: string;
  actor: TaskActor;
  kind: TaskKind;
  startedAt?: string;
  estimatedFinishAt?: string;
  /** De onde veio o conteudo da tarefa (ADR 0082). */
  origin?: DataOrigin;
}

export interface ArtifactDtoOf<TType extends ArtifactType, TData> {
  id: string;
  name: string;
  type: TType;
  schemaVersion: number;
  data: TData;
  /**
   * A IA que escreveu o conteudo quando ele nasceu: o modelo do chat, o dos agentes do pedido, o da transcricao ou o
   * que calculou o alimento. Ausente no artefato feito por pessoa e quando a API nao sabe quem foi (o MCP, o agente que escreve por fora). Editar
   * nao muda.
   */
  model?: ArtifactModelDto;
  /** Artefato global: sem dono, todos leem e ninguem edita pelo app. */
  global: boolean;
  /** Copia de outro artefato, feita para uma tarefa. Nao aparece nas listas. */
  derived: boolean;
  /** Preenchido pela API de artefatos (vazio no artefato solto); ausente nos artefatos que uma tarefa devolve. */
  tasks?: ArtifactTaskLinkDto[];
  /**
   * O projeto do artefato (ADR 0028). Preenchido pela API de artefatos em todo artefato com dono; ausente no global
   * e nos artefatos que uma tarefa devolve.
   */
  project?: ProjectDto;
  tags: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** A execucao de agente que criou o artefato. Ausente no que uma pessoa ou o servidor criou. */
  createdByRunId?: string;
  /**
   * Quando a pessoa salvou o artefato em Salvos (ADR 0048), em ISO-8601. Ausente, ele nao esta salvo. E o que ordena
   * a lista Salvos, do mais recente para o mais antigo; nao e edicao (nao muda `revision` nem `updatedAt`).
   */
  bookmarkedAt?: string;
  /** De onde veio o conteudo (ADR 0082): a pessoa, o modelo ou o modelo depois de ler algo de fora (`tool`). */
  origin?: DataOrigin;
  /**
   * A tela do artefato em JSON (ADR 0074), montada pelo servidor na leitura e nunca guardada. Vem no artefato aberto e
   * nos de uma tarefa aberta, quando o tipo e um registro; ausente nas listas e nos tipos de texto ou de arquivo.
   */
  view?: ArtifactView;
}

/** Um artefato: `type` + `schemaVersion` dizem que forma o `data` tem. */
export type ArtifactDto =
  | ArtifactDtoOf<"text", TextData>
  | ArtifactDtoOf<"news", TextData>
  | ArtifactDtoOf<"email_summary", TextData>
  | ArtifactDtoOf<"whatsapp_summary", TextData>
  | ArtifactDtoOf<"youtube_transcript", SavedContentData>
  | ArtifactDtoOf<"web_page", SavedContentData>
  | ArtifactDtoOf<"food", FoodData>
  | (ArtifactDtoOf<"sleep", SleepData> & {
      /**
       * Só na leitura de um artefato de Sono (`GET /api/artifacts/:id`), calculada na hora e nunca guardada: a noite do
       * mesmo dono com a maior `date` anterior à desta, até 7 dias antes. `null`: não há (ou esta noite não tem `date`).
       * Ausente nas listas e nos artefatos que uma tarefa devolve.
       */
      previousNight?: SleepPreviousNight | null;
    })
  | ArtifactDtoOf<"training", TrainingData>
  | ArtifactDtoOf<"workout", WorkoutData>
  | ArtifactDtoOf<"walking_running", WalkingRunningData>
  | ArtifactDtoOf<"treadmill", TreadmillData>
  | ArtifactDtoOf<"free_training", FreeTrainingData>
  | (ArtifactDtoOf<"custom", CustomArtifactData> & {
      /** O tipo criado pela pessoa: o nome, o icone e o matiz da capsula. Vem tambem nas listas. */
      customType: CustomArtifactTypeRef;
    })
  | ArtifactDtoOf<"skill", AgentFileData>
  | ArtifactDtoOf<"agent", AgentFileData>
  | ArtifactDtoOf<"router", TextData>;
