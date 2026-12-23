import type { DataOrigin } from "@repo/contracts/data-origin";
import { originAfter } from "../provenance";
import { Artifact } from "../artifacts/entities/artifact.entity";
import { ArtifactNotFoundError } from "../artifacts/errors/artifact.errors";
import type { WorkoutCatalog } from "../artifacts/ports/workout-catalog";
import type { ArtifactRepository } from "../artifacts/ports/artifact-repository";
import { EMPTY_FOOD_TOTALS } from "../artifacts/types/food-data";
import type { SleepData } from "../artifacts/types/sleep-data";
import type { ArtifactModel } from "../artifacts/value-objects/artifact-model";
import { ArtifactId } from "../artifacts/value-objects/artifact-id";
import { ProjectNotFoundError } from "../projects/errors/project.errors";
import type { ProjectQuery } from "../projects/ports/project-query";
import type { RecurrenceRepository } from "../recurrences/ports/recurrence-repository";
import { Recurrence } from "../recurrences/entities/recurrence.entity";
import { RecurrenceNotFoundError } from "../recurrences/errors/recurrence.errors";
import { buildOccurrence, resolveTemplate, storedTemplateOf } from "../recurrences/services/recurrence-templates";
import { reviseSeries } from "../recurrences/services/revise-series";
import {
  changesNothing,
  newSeriesOf,
  planSeriesEdit,
  type AgentNewSeries,
  type AgentSeriesEdit,
} from "../recurrences/services/series-rules";
import { TIME_ZONE } from "../time-zone";
import { ProjectPlan } from "./project-plan";
import { youtubeSaveOf } from "./youtube-save";
import type { TranscriptionRequestPlanner } from "./ports/transcription-planner";
import { dayKeyOf, expandOccurrences, shiftDayKey } from "@repo/timeline";
import type { HumanTaskKind, HumanTaskStatus, TaskPriority } from "../sets";
import { DEFAULT_TASK_KIND, Task, type TaskCreateProps } from "../tasks/entities/task.entity";
import { TaskNotFoundError } from "../tasks/errors/task.errors";
import type { TaskRepository } from "../tasks/ports/task-repository";
import { TaskId } from "../tasks/value-objects/task-id";
import type { ArtifactLink } from "../tasks/types/artifact-link";
import {
  reviseArtifactWith,
  reviseTaskWith,
  type AgentArtifactFields,
  type AgentTaskFields,
  type PlaceResolver,
} from "./agent-edits";
import type { EntityBatch, RecurrenceChange, StagedChange, SubtaskChange } from "./ports/entity-batch-writer";

/**
 * Uma tarefa nova do lote. `subtaskOf` e a posicao, na mesma lista, da tarefa principal desta. Na refeicao (`kind: "meal"`)
 * o alimento nasce junto, ja ligado: `foods` e o que foi comido como a pessoa disse e `foodName` o titulo curto dele
 * (o nome da tarefa e o do alimento). Em `sleep`, `sleep` e a noite descrita; o que nao foi dito nasce zerado.
 */
export interface AgentNewTask {
  name: string;
  kind?: HumanTaskKind;
  /** Ausente, e a tarefa de referencia, que so marca um horario. */
  status?: HumanTaskStatus;
  priority?: TaskPriority;
  longRunning?: boolean;
  startedAt?: Date;
  estimatedFinishAt?: Date;
  description?: string;
  location?: string;
  tags?: string[];
  projectId?: string;
  /** O projeto pelo nome (um que a pessoa ja tem ou um novo, criado no mesmo lote); nao se da junto com `projectId`. */
  project?: string;
  subtaskOf?: number;
  foods?: string;
  foodName?: string;
  sleep?: Partial<SleepData>;
}

/** Uma nota (artefato de texto) nova. Aparece numa tarefa nova do lote (`taskIndex`), numa que ja existe (`taskId`) ou em nenhuma. */
export interface AgentNewNote {
  name: string;
  content: string;
  tags?: string[];
  projectId?: string;
  project?: string;
  taskIndex?: number;
  taskId?: string;
}

/** Uma subtarefa nova de uma tarefa que ja existe: algo a fazer que e parte dela. O tipo e sempre `common`. */
export interface AgentNewSubtask {
  name: string;
  /** Ausente, a fazer (`todo`). */
  status?: HumanTaskStatus;
  priority?: TaskPriority;
  startedAt?: Date;
  estimatedFinishAt?: Date;
  description?: string;
}

export interface AgentTaskEdit extends AgentTaskFields {
  id: string;
  /** O projeto para onde a tarefa vai, pelo nome; nao se da junto com `projectId`. */
  project?: string;
  subtasks?: AgentNewSubtask[];
}

export interface AgentArtifactEdit extends AgentArtifactFields {
  id: string;
  project?: string;
}

/**
 * O que uma chamada de ferramenta muda de uma vez. Nao ha como apagar: nenhuma lista aceita remocao. A chave de cada coisa
 * criada vem de `writeKey(slot)`, e o `slot` e a posicao da coisa na chamada (a ordem e sempre esta: cada tarefa nova e,
 * logo depois dela, o alimento ou a noite que ela cria; depois as notas; depois as subtarefas das edicoes, na ordem das
 * edicoes). Nunca vem de um id sorteado, do relogio nem do banco: e por isso que repetir a chamada chega nas mesmas chaves.
 */
export interface AgentChangesInput {
  userId: string;
  /** A execucao que escreve, gravada em `created_by_run_id`. */
  runId?: string;
  /** A classe dela (ADR 0082): tudo o que a chamada grava a herda. */
  origin: DataOrigin;
  writeKey: (slot: number) => string;
  /** O projeto da execucao: o padrao do que o agente cria sem dizer um. */
  projectId?: string;
  /** A IA que escreve, para marcar as notas que ela cria. */
  model?: ArtifactModel;
  tasks?: readonly AgentNewTask[];
  notes?: readonly AgentNewNote[];
  taskEdits?: readonly AgentTaskEdit[];
  artifactEdits?: readonly AgentArtifactEdit[];
  /**
   * Series novas, depois de tudo o que ha acima (os `slot` das outras listas nao mexem). A serie nao tem chave propria: a
   * primeira ocorrencia dela leva a chave da posicao (um `slot` por serie), e e ela que faz o reenvio nao gravar outra.
   */
  series?: readonly AgentNewSeries[];
  /** Series alteradas, depois das novas (um `slot` por edicao, mesmo a que acabar sem mudar nada). */
  seriesEdits?: readonly AgentSeriesEdit[];
}

/** Uma tarefa ou artefato que a chamada tocou; o nome e o de agora (o contrato de execucao o resolve na leitura). */
export interface AgentTouched {
  kind: "task" | "artifact";
  id: string;
  name: string;
  artifactType?: string;
  operation: "create" | "update";
  /** De onde veio o conteudo, depois desta chamada (ADR 0082). */
  origin: DataOrigin;
  /** A outra ponta de cada ligacao feita nesta chamada: o alimento da refeicao, a nota da tarefa. */
  linkedTo: { kind: "task" | "artifact"; id: string }[];
}

export interface AgentChangesResult {
  touched: AgentTouched[];
  /** Os ids das tarefas novas, na ordem de `tasks`. */
  taskIds: string[];
  /** Os ids das notas novas, na ordem de `notes`. */
  noteIds: string[];
  /** Os projetos que a chamada criou (nomes novos); vazio quando todos ja existiam ou na repeticao de uma chamada. */
  createdProjects: { id: string; name: string }[];
  /** Os ids das series novas, na ordem de `series`. A ocorrencia de cada uma esta em `touched`. */
  seriesIds: string[];
  /** Os ids das series alteradas por esta chamada, na ordem de `seriesEdits`; a que ja tinha os valores pedidos fica de fora. */
  seriesEditedIds: string[];
  /** A chamada era a repeticao de uma ja gravada: nada foi gravado, e isto e o que ja existia. */
  replayed: boolean;
}

export interface AgentChangeDependencies {
  tasks: Pick<TaskRepository, "findById">;
  artifacts: Pick<ArtifactRepository, "findById" | "listByUserId">;
  workouts?: Pick<WorkoutCatalog, "findActiveByCodes">;
  /** Ausente, a nota que so guarda um video do YouTube fica como nota (nao vira pedido de transcricao). */
  transcriptions?: TranscriptionRequestPlanner;
  projects: Pick<ProjectQuery, "find" | "list">;
  /** Ausente, o agente nao cria nem altera series. */
  recurrences?: Pick<RecurrenceRepository, "findById">;
  places?: PlaceResolver;
  clock?: () => Date;
}

/** Uma entidade criada no lote, com a chave dela: e por ela que a repeticao a encontra. */
interface Created<T> {
  entity: T;
  key: string;
}

interface Target<T> {
  entity: T;
  expectedRevision: number;
  /** A edicao muda algo; sem isso e a repeticao de uma edicao ja feita, e so conta como tocada. */
  changed: boolean;
}

const MAX_BATCH_ITEMS = 50;

/**
 * Prepara, sem gravar, o lote que uma chamada de ferramenta do agente pede: as criacoes e as edicoes juntas, validadas contra
 * o banco e entre si. Quem grava e o `EntityBatchWriter`, numa transacao so: ou entra tudo (a refeicao com o alimento, a nota
 * com a tarefa) ou nada. O usuario vem da execucao ja autorizada; nenhuma ferramenta o recebe do modelo.
 */
export class AgentChangeStager {
  private slot = 0;
  private readonly createdTasks: Created<TaskCreateProps & { id: string }>[] = [];
  private readonly createdArtifacts: Created<Artifact>[] = [];
  private readonly updatedTasks = new Map<string, Target<Task>>();
  private readonly updatedArtifacts = new Map<string, Target<Artifact>>();
  private readonly subtasks: SubtaskChange[] = [];
  private readonly createdSeries: { recurrence: Recurrence; key: string }[] = [];
  /** A primeira ocorrencia de cada serie nova ou alterada: leva a chave da posicao e ancora o reenvio. */
  private readonly createdOccurrences: Created<Task>[] = [];
  private readonly editedSeries = new Map<string, { before: Recurrence; recurrence: Recurrence; fromDay: string }>();
  private readonly seenSeriesEdits = new Set<string>();
  private readonly links: { artifactId: string; taskId: string }[] = [];
  private readonly checkedProjects = new Set<string>();
  private projectPlan: ProjectPlan | undefined;
  /** O pedido de transcricao de um video guardado: tarefas e documento que entram no lote e o que roda na transacao dele. */
  private readonly videoTasks: StagedChange<Task>[] = [];
  private readonly videoArtifactUpdates: StagedChange<Artifact>[] = [];
  /** O que o pedido de transcricao faz depois que o lote confirma: liberar a execucao dele. */
  private readonly videoCommits: ((outcome: { replayed: boolean }) => Promise<void>)[] = [];
  private readonly videoTouched: AgentTouched[] = [];
  private videoSaved = false;
  private readonly taskIds: string[] = [];
  private readonly noteIds: string[] = [];

  constructor(
    private readonly dependencies: AgentChangeDependencies,
    private readonly input: AgentChangesInput,
  ) {}

  /** Prepara tudo o que a chamada pede. Qualquer recusa levanta o erro, e nada fica pela metade. */
  async stage(): Promise<void> {
    const { tasks = [], notes = [], taskEdits = [], artifactEdits = [], series = [], seriesEdits = [] } = this.input;
    for (const list of [tasks, notes, taskEdits, artifactEdits, series, seriesEdits]) {
      if (list.length > MAX_BATCH_ITEMS) throw new Error(`A call changes at most ${MAX_BATCH_ITEMS} items of each kind`);
    }
    await this.stageTasks(tasks);
    await this.stageNotes(notes);
    for (const edit of taskEdits) await this.stageTaskEdit(edit);
    for (const edit of artifactEdits) await this.stageArtifactEdit(edit);
    // As series por ultimo: os `slot` delas vem depois dos das outras listas, entao as chaves de antes nao se mexem.
    for (const item of series) await this.stageSeries(item);
    for (const edit of seriesEdits) await this.stageSeriesEdit(edit);
  }

  /** Nada para gravar: so edicoes que ja estavam feitas (a repeticao de uma chamada). */
  get isEmpty(): boolean {
    return (
      this.createdTasks.length === 0 &&
      this.createdArtifacts.length === 0 &&
      this.createdSeries.length === 0 &&
      this.createdOccurrences.length === 0 &&
      (this.projectPlan?.created.length ?? 0) === 0 &&
      this.videoTasks.length === 0 &&
      this.videoArtifactUpdates.length === 0 &&
      this.editedSeries.size === 0 &&
      this.subtasks.length === 0 &&
      [...this.updatedTasks.values()].every((target) => !target.changed) &&
      [...this.updatedArtifacts.values()].every((target) => !target.changed)
    );
  }

  get hasUpdates(): boolean {
    return this.updatedTasks.size + this.updatedArtifacts.size > 0;
  }

  toBatch(): EntityBatch {
    const tasks = this.createdTasks.map(({ entity }) => ({ op: "create" as const, entity: Task.create(entity) }));
    return {
      userId: this.input.userId,
      origin: this.input.origin,
      projects: (this.projectPlan?.created ?? []).map(({ id, name }) => ({ id, name, createdByRunId: this.input.runId })),
      artifacts: [
        ...this.createdArtifacts.map(({ entity }) => ({ op: "create" as const, entity })),
        ...this.videoArtifactUpdates,
        ...[...this.updatedArtifacts.values()]
          .filter((target) => target.changed)
          .map(({ entity, expectedRevision }) => ({ op: "update" as const, entity, expectedRevision })),
      ],
      recurrences: this.createdSeries.map(({ recurrence }) => recurrence),
      recurrenceChanges: [...this.editedSeries.entries()].map(([, change]): RecurrenceChange => ({
        op: "update",
        recurrence: change.recurrence,
        expectedRevision: change.before.revision,
        fromDay: change.fromDay,
      })),
      tasks: [
        ...tasks,
        ...this.createdOccurrences.map(({ entity }) => ({ op: "create" as const, entity })),
        ...this.videoTasks,
        ...[...this.updatedTasks.values()]
          .filter((target) => target.changed)
          .map(({ entity, expectedRevision }) => ({ op: "update" as const, entity, expectedRevision })),
      ],
      subtasks: [...this.subtasks],
    };
  }

  /** Depois que o lote confirmou (tambem o reenviado): o que a chamada deixou para fazer fora da transacao de `app.db`. */
  async afterCommit(replayed: boolean): Promise<void> {
    for (const run of this.videoCommits) await run({ replayed });
  }

  /**
   * O que a chamada tocou. `existing` mapeia a chave de cada coisa criada ao que ja estava gravado, quando a chamada e a
   * repeticao de uma ja feita: os ids vao ser os de la, e nao os sorteados agora.
   */
  result(existing: { tasks: readonly Task[]; artifacts: readonly Artifact[] } | undefined): AgentChangesResult {
    const taskByKey = new Map((existing?.tasks ?? []).map((task) => [task.idempotencyKey, task]));
    const artifactByKey = new Map((existing?.artifacts ?? []).map((artifact) => [artifact.idempotencyKey, artifact]));
    const finalId = new Map<string, string>();
    const names = new Map<string, string>();
    for (const { entity, key } of this.createdTasks) {
      const stored = taskByKey.get(key);
      finalId.set(entity.id, stored?.id ?? entity.id);
      names.set(entity.id, stored?.name ?? entity.name);
    }
    for (const { entity, key } of this.createdArtifacts) {
      const stored = artifactByKey.get(key);
      finalId.set(entity.id, stored?.id ?? entity.id);
      names.set(entity.id, stored?.name ?? entity.name);
    }
    for (const { entity, key } of this.createdOccurrences) {
      const stored = taskByKey.get(key);
      finalId.set(entity.id, stored?.id ?? entity.id);
      names.set(entity.id, stored?.name ?? entity.name);
    }
    // A serie nao tem chave: o reenvio a acha pela ocorrencia que a chamada gravou.
    const seriesId = (series: { recurrence: Recurrence; key: string }) =>
      taskByKey.get(series.key)?.occurrence?.recurrenceId ?? series.recurrence.id;
    const id = (staged: string) => finalId.get(staged) ?? staged;
    // O que ja existia (a repeticao) volta com a classe gravada; o que nasce agora, com a de quem grava.
    const createdOrigin = (key: string) =>
      (taskByKey.get(key) ?? artifactByKey.get(key))?.origin ??
      originAfter(this.input.origin, { origin: "model", contentRewritten: true });

    const linkedTo = (kind: "task" | "artifact", stagedId: string) =>
      this.links
        .filter((link) => (kind === "task" ? link.taskId : link.artifactId) === stagedId)
        .map((link) => (kind === "task" ? { kind: "artifact" as const, id: id(link.artifactId) } : { kind: "task" as const, id: id(link.taskId) }));

    const touched: AgentTouched[] = [
      ...this.createdTasks.map(({ entity, key }): AgentTouched => ({
        kind: "task", id: id(entity.id), name: names.get(entity.id) ?? entity.name, operation: "create", origin: createdOrigin(key),
        linkedTo: linkedTo("task", entity.id),
      })),
      ...this.videoTouched,
      ...this.createdOccurrences.map(({ entity, key }): AgentTouched => ({
        kind: "task", id: id(entity.id), name: names.get(entity.id) ?? entity.name, operation: "create",
        origin: taskByKey.get(key)?.origin ?? entity.signedBy(this.input.origin).origin, linkedTo: [],
      })),
      ...this.createdArtifacts.map(({ entity, key }): AgentTouched => ({
        kind: "artifact", id: id(entity.id), name: names.get(entity.id) ?? entity.name, artifactType: entity.type,
        operation: "create", origin: createdOrigin(key), linkedTo: linkedTo("artifact", entity.id),
      })),
      ...[...this.updatedTasks.values()].map(({ entity, changed }): AgentTouched => ({
        kind: "task", id: entity.id, name: entity.name, operation: "update",
        origin: changed ? entity.signedBy(this.input.origin).origin : entity.origin, linkedTo: linkedTo("task", entity.id),
      })),
      ...[...this.updatedArtifacts.values()].map(({ entity, changed }): AgentTouched => ({
        kind: "artifact", id: entity.id, name: entity.name, artifactType: entity.type, operation: "update",
        origin: changed ? entity.signedBy(this.input.origin).origin : entity.origin, linkedTo: linkedTo("artifact", entity.id),
      })),
    ];
    return {
      touched,
      taskIds: this.taskIds.map(id),
      noteIds: this.noteIds.map(id),
      createdProjects: existing ? [] : (this.projectPlan?.created ?? []).map(({ id, name }) => ({ id, name })),
      seriesIds: this.createdSeries.map(seriesId),
      seriesEditedIds: [...this.editedSeries.keys()],
      replayed: existing !== undefined,
    };
  }

  private key(): string {
    return this.input.writeKey(this.slot++);
  }

  private async stageTasks(specs: readonly AgentNewTask[]): Promise<void> {
    const now = this.dependencies.clock?.() ?? new Date();
    const ids = specs.map(() => TaskId.create());
    for (const [index, spec] of specs.entries()) {
      const parent = spec.subtaskOf;
      if (parent !== undefined && (!Number.isInteger(parent) || parent < 0 || parent >= specs.length || parent === index)) {
        throw new Error(`subtaskOf must be the position of another task in the same list (got ${String(parent)} for task ${index})`);
      }
    }
    for (const [index] of specs.entries()) {
      let steps = 0;
      for (let at: number | undefined = index; at !== undefined; at = specs[at]?.subtaskOf) {
        steps += 1;
        if (steps > specs.length) throw new Error("subtaskOf makes a task a subtask of its own subtask");
      }
    }

    // Os projetos de todas as tarefas antes de montar qualquer uma: a subtarefa sem projeto proprio fica no da principal.
    const spoken: (string | undefined)[] = [];
    for (const spec of specs) spoken.push(await this.projectIdOf(spec));

    for (const [index, spec] of specs.entries()) {
      const id = ids[index] as string;
      const projectId =
        spoken[index] ?? (spec.subtaskOf === undefined ? undefined : spoken[spec.subtaskOf]) ?? this.input.projectId;
      await this.assertProject(projectId);

      const tracked = spec.status !== undefined || spec.longRunning === true;
      const startedAt = spec.startedAt ?? (tracked ? undefined : now);
      const endsBeforeStart =
        startedAt !== undefined && spec.estimatedFinishAt !== undefined && spec.estimatedFinishAt.getTime() < startedAt.getTime();
      const said = spec.location?.trim();
      const location = said ? ((await this.dependencies.places?.resolve(said)) ?? said) : undefined;
      const kind = spec.kind ?? DEFAULT_TASK_KIND;
      const meal = kind === "meal";
      const name = meal ? spec.foodName?.trim() || spec.name : spec.name;
      const key = this.key();

      const artifactLinks: ArtifactLink[] = [];
      const props: TaskCreateProps & { id: string } = {
        id,
        userId: this.input.userId,
        kind,
        status: spec.status,
        priority: spec.priority,
        name,
        description: spec.description,
        location,
        startedAt,
        estimatedFinishAt: endsBeforeStart ? undefined : spec.estimatedFinishAt,
        tags: spec.tags,
        longRunning: spec.longRunning,
        artifactLinks,
        projectId,
        createdByRunId: this.input.runId,
        idempotencyKey: key,
      };
      this.createdTasks.push({ entity: props, key });
      this.taskIds.push(id);

      if (meal) {
        const description = spec.foods?.trim() || spec.description?.trim() || spec.name;
        this.createdArtifact(
          Artifact.create({
            id: ArtifactId.create(),
            userId: this.input.userId,
            name,
            type: "food",
            data: { description, items: [], totals: { ...EMPTY_FOOD_TOTALS }, generation: { status: "pending" } },
            createdByRunId: this.input.runId,
            idempotencyKey: this.key(),
          }),
          props,
        );
      } else if (kind === "sleep" && spec.sleep) {
        const spoken = definedOnly(spec.sleep);
        this.createdArtifact(
          Artifact.create({
            id: ArtifactId.create(),
            userId: this.input.userId,
            type: "sleep",
            // Duracao e nota que a pessoa nao disse nascem zeradas: sem elas o dominio recusaria a noite.
            data: { ...spoken, trackedSleepTime: spoken.trackedSleepTime ?? 0, score: spoken.score ?? 0 },
            createdByRunId: this.input.runId,
            idempotencyKey: this.key(),
          }),
          props,
        );
      }
    }

    for (const [index, spec] of specs.entries()) {
      if (spec.subtaskOf === undefined) continue;
      this.subtasks.push({ op: "add", parentId: ids[spec.subtaskOf] as string, subtaskId: ids[index] as string });
    }
  }

  private createdArtifact(artifact: Artifact, task?: TaskCreateProps & { id: string }): void {
    this.createdArtifacts.push({ entity: artifact, key: artifact.idempotencyKey as string });
    if (task) this.linkNew(artifact.id, task);
  }

  /** O artefato aparece numa tarefa nova do lote. */
  private linkNew(artifactId: string, task: TaskCreateProps & { id: string }): void {
    (task.artifactLinks as ArtifactLink[]).push({ artifactId, relation: "creates", fromRecurrence: false });
    this.links.push({ artifactId, taskId: task.id });
  }

  private async stageNotes(notes: readonly AgentNewNote[]): Promise<void> {
    for (const note of notes) {
      if (note.taskIndex !== undefined && note.taskId !== undefined) {
        throw new Error("Give one of taskIndex and taskId for a note, not both");
      }
      const destination =
        note.taskIndex === undefined ? undefined : this.createdTasks[note.taskIndex]?.entity;
      if (note.taskIndex !== undefined && (!Number.isInteger(note.taskIndex) || !destination || note.taskIndex >= this.taskIds.length)) {
        throw new Error(`taskIndex must be the position of a task of this call (got ${String(note.taskIndex)})`);
      }
      const existing = note.taskId === undefined ? undefined : await this.loadTask(note.taskId);
      const said = await this.projectIdOf(note);
      const projectId = said ?? this.input.projectId;
      await this.assertProject(projectId);

      // Uma nota que so guarda um video do YouTube vira o pedido de transcricao dele, como pela extensao (spec #39).
      const video = this.dependencies.transcriptions ? youtubeSaveOf("text", note.content) : null;
      const artifact = video
        ? await this.stageVideo(video.url, said)
        : Artifact.create({
            id: ArtifactId.create(),
            userId: this.input.userId,
            name: note.name,
            type: "text",
            data: { body: note.content },
            tags: note.tags,
            projectId,
            model: this.input.model,
            createdByRunId: this.input.runId,
            idempotencyKey: this.key(),
          });
      this.noteIds.push(artifact.id);
      if (!video) this.createdArtifact(artifact, destination);
      else if (destination) this.linkNew(artifact.id, destination);

      if (existing) {
        const current = this.updatedTasks.get(existing.id)?.entity ?? existing;
        const linked = current.revise({
          artifactLinks: [...current.artifactLinks, { artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
        }, this.dependencies.clock?.());
        this.setTaskUpdate(existing, linked, true);
        this.links.push({ artifactId: artifact.id, taskId: existing.id });
      }
    }
  }

  /**
   * O pedido de transcricao do video: o documento "Transcricao na fila" na Leitura diaria e a tarefa de agente que espera o
   * servico local. Gasta duas chaves da chamada (o documento e o pedido), qualquer que seja o caminho, para que as das notas
   * seguintes nao dependam do estado do banco. Um video por chamada: dois entrariam na mesma Leitura diaria do dia.
   */
  private async stageVideo(url: string, projectId: string | undefined): Promise<Artifact> {
    const artifactKey = this.key();
    const requestKey = this.key();
    if (this.videoSaved) throw new Error("Save one YouTube video per call: give each video its own apply_changes call");
    this.videoSaved = true;
    const plan = await (this.dependencies.transcriptions as TranscriptionRequestPlanner).plan({
      userId: this.input.userId,
      runId: this.input.runId,
      url,
      requestKey,
      artifactKey,
      now: this.dependencies.clock?.() ?? new Date(),
      projectId,
    });
    this.videoTasks.push(...plan.tasks);
    if (plan.afterCommit) this.videoCommits.push(plan.afterCommit);
    let artifact: Artifact | undefined;
    for (const change of plan.artifacts) {
      if (change.op === "create") artifact = change.entity;
      else if (change.op === "update") {
        artifact = change.entity;
        this.videoArtifactUpdates.push(change);
      }
    }
    if (artifact?.idempotencyKey === artifactKey) {
      // O documento novo: leva a chave e e o que a repeticao da chamada reconhece.
      this.createdArtifacts.push({ entity: artifact, key: artifactKey });
    } else {
      this.videoTouched.push({
        kind: "artifact", id: plan.artifactId, name: plan.artifactName, artifactType: "youtube_transcript", operation: "update",
        // O documento que ja existia guarda o que o servico de transcricao escreveu.
        origin: "tool", linkedTo: [],
      });
    }
    return artifact ?? ({ id: plan.artifactId } as Artifact);
  }

  private async stageTaskEdit(edit: AgentTaskEdit): Promise<void> {
    const { id, subtasks = [], project, ...rest } = edit;
    const original = await this.loadTask(id);
    const fields = { ...rest, projectId: await this.projectIdOf({ project, projectId: rest.projectId }) };
    await this.assertProject(fields.projectId);
    const current = this.updatedTasks.get(id)?.entity ?? original;
    const revised = await reviseTaskWith(current, fields, this.dependencies.places, this.dependencies.clock?.());
    this.setTaskUpdate(original, revised ?? current, revised !== undefined);

    const parentProject = (revised ?? current).projectId ?? undefined;
    for (const subtask of subtasks) {
      const key = this.key();
      const taskId = TaskId.create();
      this.createdTasks.push({
        key,
        entity: {
          id: taskId,
          userId: this.input.userId,
          kind: "common",
          status: subtask.status ?? "todo",
          priority: subtask.priority,
          name: subtask.name,
          description: subtask.description,
          startedAt: subtask.startedAt,
          estimatedFinishAt: subtask.estimatedFinishAt,
          ...(parentProject ? { projectId: parentProject } : {}),
          createdByRunId: this.input.runId,
          idempotencyKey: key,
        },
      });
      this.subtasks.push({ op: "add", parentId: id, subtaskId: taskId });
    }
  }

  private async stageArtifactEdit(edit: AgentArtifactEdit): Promise<void> {
    const { id, project, ...rest } = edit;
    const fields = { ...rest, projectId: await this.projectIdOf({ project, projectId: rest.projectId }) };
    await this.assertProject(fields.projectId);
    const original = await this.dependencies.artifacts.findById(id);
    if (!original || original.userId !== this.input.userId) throw new ArtifactNotFoundError(`Artifact not found: ${id}`);
    const current = this.updatedArtifacts.get(id)?.entity ?? original;
    const revised = await reviseArtifactWith(current, fields, this.dependencies);
    this.updatedArtifacts.set(id, {
      entity: revised ?? current,
      expectedRevision: this.updatedArtifacts.get(id)?.expectedRevision ?? original.revision,
      changed: (this.updatedArtifacts.get(id)?.changed ?? false) || revised !== undefined,
    });
  }


  /**
   * Uma serie nova: a regra do que foi dito (com os padroes do servidor), o template resolvido e a primeira ocorrencia de hoje
   * em diante, que entra no mesmo lote com a chave da posicao. As demais saem da materializacao preguicosa.
   */
  private async stageSeries(spec: AgentNewSeries): Promise<void> {
    const key = this.key();
    const now = this.dependencies.clock?.() ?? new Date();
    const said = spec.location?.trim();
    const location = said ? ((await this.dependencies.places?.resolve(said)) ?? said) : undefined;
    const projectId = (await this.projectIdOf(spec)) ?? this.input.projectId;
    await this.assertProject(projectId);

    const { rule, template } = newSeriesOf({ ...spec, location, projectId }, dayKeyOf(now, TIME_ZONE), TIME_ZONE);
    const recurrence = Recurrence.create(
      { userId: this.input.userId, rule, template: { ...resolveTemplate(this.input.userId, template, rule) } },
      now,
    );
    const day = firstOccurrenceDay(recurrence, dayKeyOf(now, rule.timeZone));
    if (!day) throw new Error("The recurrence has no occurrence from today on");
    this.createdSeries.push({ recurrence, key });
    this.stageOccurrence(recurrence, day, key);
  }

  /**
   * Altera a serie de hoje em diante: as ocorrencias futuras que ninguem mexeu a mao saem e a primeira da regra nova entra neste
   * lote. Os valores sao absolutos: a serie que ja esta como pedido nao muda (nem sobe a revisao), e o reenvio da chamada
   * que a mudou e reconhecido pela chave da ocorrencia nova.
   */
  private async stageSeriesEdit(asked: AgentSeriesEdit): Promise<void> {
    const key = this.key();
    const { id } = asked;
    if (this.seenSeriesEdits.has(id)) throw new Error(`The recurrence ${id} is changed more than once in this call: give all the changes in one edit`);
    this.seenSeriesEdits.add(id);
    if (changesNothing(asked)) return;

    const repository = this.dependencies.recurrences;
    if (!repository) throw new Error("Recurrences are not available in this workspace");
    const current = await repository.findById(id);
    if (!current || current.userId !== this.input.userId) throw new RecurrenceNotFoundError(`Recurrence not found: ${id}`);
    // As ocorrencias que a serie leva embora sairiam do lote no meio de uma edicao delas.
    for (const { entity } of this.updatedTasks.values()) {
      if (entity.occurrence?.recurrenceId === id) {
        throw new Error(`An occurrence of the recurrence ${id} is changed in this same call: change the series in another call`);
      }
    }

    const said = asked.location?.trim();
    const edit = said ? { ...asked, location: (await this.dependencies.places?.resolve(said)) ?? said } : asked;
    const now = this.dependencies.clock?.() ?? new Date();
    const { recurrence, fromDay } = reviseSeries(current, planSeriesEdit(current, edit, TIME_ZONE), now);
    if (sameSeries(current, recurrence)) return;

    this.editedSeries.set(id, { before: current, recurrence, fromDay });
    const day = firstOccurrenceDay(recurrence, fromDay);
    if (day) this.stageOccurrence(recurrence, day, key);
  }

  /** A primeira ocorrencia da serie, com a execucao e a chave; nasce subtarefa da principal do template, como as que a serie gera depois. */
  private stageOccurrence(recurrence: Recurrence, day: string, key: string): void {
    const occurrence = buildOccurrence(recurrence, day, undefined, { createdByRunId: this.input.runId, idempotencyKey: key });
    this.createdOccurrences.push({ entity: occurrence, key });
    const parentId = storedTemplateOf(recurrence).parentTaskId;
    if (parentId) this.subtasks.push({ op: "add", parentId, subtaskId: occurrence.id });
  }

  /** So tarefas de pessoa do usuario: os pedidos e os passos do agente nao sao alvo de edicao. */
  private async loadTask(id: string): Promise<Task> {
    const task = await this.dependencies.tasks.findById(id);
    if (!task || task.userId !== this.input.userId) throw new TaskNotFoundError(`Task not found: ${id}`);
    return task;
  }

  private setTaskUpdate(original: Task, entity: Task, changed: boolean): void {
    const previous = this.updatedTasks.get(original.id);
    this.updatedTasks.set(original.id, {
      entity,
      expectedRevision: previous?.expectedRevision ?? original.revision,
      changed: (previous?.changed ?? false) || changed,
    });
  }

  /**
   * O projeto que a especificacao diz: o nome (achado entre os do usuario ou, sendo novo, planejado para nascer no lote) ou o id.
   * O catalogo e lido uma vez, na primeira vez que um nome aparece.
   */
  private async projectIdOf(spec: { project?: string; projectId?: string }): Promise<string | undefined> {
    if (spec.project === undefined) return spec.projectId;
    if (spec.projectId !== undefined) throw new Error("Give project (the name) or projectId, not both");
    this.projectPlan ??= new ProjectPlan(await this.dependencies.projects.list(this.input.userId));
    return this.projectPlan.idOf(spec.project);
  }

  private async assertProject(projectId: string | undefined): Promise<void> {
    // Um projeto planejado ainda nao existe no banco: o escritor o cria antes de tudo.
    if (projectId === undefined || this.checkedProjects.has(projectId) || this.projectPlan?.isPlanned(projectId)) return;
    if (!(await this.dependencies.projects.find(this.input.userId, projectId))) throw new ProjectNotFoundError();
    this.checkedProjects.add(projectId);
  }
}

/** Quatro anos a frente cobrem ate o 29 de fevereiro: a primeira ocorrencia de qualquer regra valida cai ali. */
function firstOccurrenceDay(recurrence: Recurrence, from: string): string | undefined {
  return expandOccurrences(recurrence.rule, from, shiftDayKey(from, 366 * 4))[0];
}

/** A regra e o template iguais, sem contar a ordem das chaves. A marca d'agua e a revisao nao contam. */
function sameSeries(left: Recurrence, right: Recurrence): boolean {
  return canonical(left.rule) === canonical(right.rule) && canonical(left.template) === canonical(right.template);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
      : entry,
  );
}

function definedOnly<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null)) as T;
}
