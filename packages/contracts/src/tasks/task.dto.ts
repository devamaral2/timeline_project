import type { ArtifactDto, ArtifactType } from "../artifacts/artifact.dto";
import type { RecurrenceRule } from "../recurrences/recurrence-rule";
import type { TaskActor, TaskArtifactRelation, TaskKind, TaskPriority, TaskSituation, TaskStatus } from "./task-types";
import type { ModelSelection } from "../agent/model.dto";
import type { AgentProfileName } from "../agent/agent-profile-names";
import type { NotificationOffsetMinutes } from "./notification-offset-minutes";
import type { Schedule } from "./schedule";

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
  /** A marca que o projeto teria sem escolha nenhuma. */
  automatic: ProjectMarkDto;
  createdAt: string;
  updatedAt: string;
}

/**
 * `GET /api/projects/:projectId`: os detalhes do projeto. De cada lista vem o comeco, do mexido mais recentemente para o mais
 * antigo (10, ou o que `taskLimit` e `artifactLimit` pedirem), e `total`, quantos sao ao todo.
 */
export interface ProjectDetailDto extends ProjectInfoDto {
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
  /** O projeto da tarefa: toda tarefa tem um, de pessoa ou de agente. */
  project: ProjectDto;
  /** So no pedido de agente que terminou: o que o usuario decidiu dele. Ausente nas demais tarefas. */
  situation?: TaskSituation;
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
  /**
   * A escolha de provedor, modelo e esforco que o pedido da tarefa de agente levou. Ausente quando o pedido nao
   * levou nenhuma (rota por passos, Hermes) e em tarefa de pessoa. A lista so desenha o simbolo do provedor.
   */
  model?: ModelSelection;
  /**
   * So na conversa (tarefa `chat`) que o primeiro turno abriu com o Hermes: a lista desenha o robô ao lado da marca do
   * provedor (o Hermes roda pelo OpenRouter, que e a marca). Ausente nas demais; nunca `false`.
   */
  hermes?: true;
  /**
   * So na tarefa de agente que um perfil atendeu (spec #321, ADR 0038): o perfil do ultimo passo que o executou, gravado
   * quando o passo nasce, para a gaveta de execucao e a lista dizerem quem trabalha. Ausente nas demais, e nas conversas do
   * Hermes antigo, que seguem lendo `hermes`. Na tarefa agendada (`cron`, ADR 0036) que escolheu um perfil, e o perfil
   * escolhido, que a executa direto (nao o do passo, que fica em `data.stepAgent`).
   */
  agent?: AgentProfileName;
  /**
   * So na conversa (tarefa `chat`) com o Claude Code da maquina da pessoa (rota `local`, ADR 0032): a lista diz de onde veio
   * a conversa e o campo de mensagem fica desligado fora do computador de origem. Ausente nas demais; nunca `false`.
   */
  local?: true;
  /** So na tarefa agendada (`cron`, ADR 0036): o agendamento, para a lista escrever a regra. Ausente nas demais. */
  schedule?: Schedule;
  /** So na execucao agendada (`cron_run`): qual tentativa ela e, a partir de 1. Ausente nas demais. */
  attempt?: number;
}

export interface TaskArtifactDto {
  relation: TaskArtifactRelation;
  /** O vinculo veio da serie, e nao de uma edicao desta ocorrencia. */
  fromRecurrence: boolean;
  artifact: ArtifactDto;
}

/**
 * Um pedido ao agente que criou ou alterou a tarefa ("criado por", "atualizado
 * por"). A lista tem uma linha por relacao: a tarefa criada por um pedido e
 * alterado depois por outro traz as duas.
 */
export interface TaskRequestDto {
  /** A tarefa do pedido: a tela de detalhe dele abre por este id. */
  id: string;
  /** O inicio do que o usuario pediu. */
  name: string;
  /** O tipo da tarefa do pedido: o detalhe desenha o icone dele. Ausente nos dados antigos. */
  kind?: TaskKind;
  relation: "generates" | "updates";
  /** Quando o pedido gravou a mudanca (ISO 8601). */
  at: string;
}

export interface TaskDto extends TaskCardDto {
  /** Os artefatos da tarefa, na ordem em que aparecem. */
  artifacts: TaskArtifactDto[];
  /** As subtarefas desta. */
  subtaskIds: string[];
  /** Os pedidos que criaram e alteraram a tarefa, do mais antigo ao mais novo. So o detalhe traz. */
  requests: TaskRequestDto[];
}

export interface AgendaPageDto {
  items: TaskCardDto[];
  nextCursor?: string;
}
