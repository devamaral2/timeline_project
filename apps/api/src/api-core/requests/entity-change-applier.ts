import type { ArtifactModel } from "../../domain";
import type { ArtifactRepository, EntityBatchWriter, RecurrenceRepository, TaskRepository } from "../../domain/ports";
import { AgentChangeSession, type StagedRef } from "../agent/services/agent-change-session";
import type { CreateTaskUseCase } from "../tasks/create-task.usecase";
import { ProjectPlan } from "../projects/project-plan";
import type { ProjectQuery } from "../../domain/ports";
import type { EntityOutput } from "./request-agent-schemas";
import type { EditCandidate } from "./request-candidates";
import {
  applyArtifactEdits, applySeriesEdits, applyTaskEdits, stageNewArtifacts, stageNewSeries, stageNewTasks, type Places,
} from "./request-entity-changes";
import type { LinkRecord, NewEntity } from "./request-store";

export interface StepRepositories {
  tasks: TaskRepository;
  artifacts: ArtifactRepository;
  recurrences?: RecurrenceRepository;
}

/** O que cada lista de um lote pode alterar: os candidatos do tipo dela e o que uma consulta trouxe. */
export interface AllowedIds {
  tasks: Set<string>;
  artifacts: Set<string>;
  series: Set<string>;
}

export function allowedOf(candidates: readonly EditCandidate[]): AllowedIds {
  const ids = (kind: EditCandidate["kind"]) => new Set(candidates.filter((candidate) => candidate.kind === kind).map((candidate) => candidate.id));
  return { tasks: ids("task"), artifacts: ids("artifact"), series: ids("recurrence") };
}

/** Os ids que o agente ja tem na mao valem para qualquer tipo de entidade: quem confere o tipo e o escritor. */
export function allowEverywhere(allowed: AllowedIds, ids: Iterable<string>): void {
  for (const id of ids) {
    allowed.tasks.add(id);
    allowed.artifacts.add(id);
    allowed.series.add(id);
  }
}

/** Um lote: tudo o que um pedido cria e altera, sem o campo `query`. */
export type EntityChanges = Omit<EntityOutput, "query">;

/** O lote ja preparado numa sessao, ainda nao gravado. */
export interface PreparedChanges {
  session: AgentChangeSession;
  projects: ProjectPlan;
  entities: NewEntity[];
  links: LinkRecord[];
}

const key = (ref: StagedRef) => `${ref.kind}:${ref.id}`;

/**
 * Valida e prepara um lote de criacoes e alteracoes numa sessao so, e o grava numa transacao so (`EntityBatchWriter`):
 * ou o lote inteiro entra, ou nada entra. E o que o agente de escrita dos passos (`entity`) e a ferramenta
 * `apply_changes` dos agentes pi compartilham. Quem chama diz o que mais entra na mesma transacao (`afterWrite`).
 */
export class EntityChangeApplier {
  constructor(
    private readonly deps: {
      batchWriter: EntityBatchWriter;
      repositories: StepRepositories;
      createTask: CreateTaskUseCase;
      projects: Pick<ProjectQuery, "list">;
      places?: Places;
      /** Pede a transcrição de um vídeo do YouTube para a pessoa e devolve o id do documento dele. */
      transcribe?: (url: string, userId: string) => Promise<string>;
    },
  ) {}

  /** Valida o lote e o prepara; nada e gravado. Um alvo fora dos permitidos, ou invalido, lanca. */
  async prepare(input: {
    userId: string;
    now: Date;
    changes: EntityChanges;
    allowed: AllowedIds;
    writer?: ArtifactModel;
  }): Promise<PreparedChanges> {
    const { userId, now, changes, allowed, writer } = input;
    const session = new AgentChangeSession(userId, this.deps.repositories, this.deps.createTask, () => now);
    const catalog = await this.deps.projects.list(userId);
    const projects = new ProjectPlan(catalog);
    const { entities, links } = await this.stage(session, changes, allowed, userId, projects, writer);
    return { session, projects, entities, links };
  }

  /** Grava o lote preparado, junto com o que `afterWrite` acrescenta na mesma transacao. */
  async commit(
    prepared: PreparedChanges,
    options: {
      requestId: string;
      afterWrite: (tx: unknown, written: { entities: NewEntity[]; links: LinkRecord[] }) => Promise<void>;
      /** O lote nao encerra o job em curso: o agente com ferramentas grava varios por sessao. */
      keepJob?: boolean;
    },
  ): Promise<void> {
    const { session, projects, entities, links } = prepared;
    await this.deps.batchWriter.commit({
      ...session.toBatch(),
      requestId: options.requestId,
      projects: projects.created,
      afterWrite: (tx) => options.afterWrite(tx, { entities, links }),
      ...(options.keepJob ? { keepJob: true } : {}),
    });
  }

  /**
   * Prepara tudo na sessao, na ordem em que as ligacoes precisam: as criacoes, depois as alteracoes. O que nasce e
   * "criado" e o que ja existia e "alterado"; numa serie alterada, a ocorrencia que a mudanca mostra e nova no
   * banco, mas e fruto de uma edicao.
   */
  private async stage(
    session: AgentChangeSession, output: EntityChanges, allowed: AllowedIds, userId: string, projects: ProjectPlan,
    writer?: ArtifactModel,
  ): Promise<{ entities: NewEntity[]; links: LinkRecord[] }> {
    const { places, transcribe } = this.deps;
    const seen = new Set<string>();
    const entities: NewEntity[] = [];
    /** O que a sessao preparou desde a ultima chamada: os criados e os alterados, com a operacao que o pedido mostra. */
    const take = (created: NewEntity["operation"], updated: NewEntity["operation"] = "update") => {
      const result = session.result();
      for (const [refs, operation] of [[result.updated, updated], [result.created, created]] as const) {
        for (const ref of refs) {
          if (seen.has(key(ref))) continue;
          seen.add(key(ref));
          entities.push({ ...ref, operation });
        }
      }
    };

    const tasks = await stageNewTasks(session, output.tasks, places, projects);
    const { links: artifactLinks, videos } = await stageNewArtifacts(
      session, output.artifacts, tasks.ids, allowed.tasks, transcribe ? (url) => transcribe(url, userId) : undefined, writer,
      projects,
    );
    await stageNewSeries(session, output.series, places, projects);
    take("create");
    // O documento do vídeo já foi gravado pelo pedido de transcrição; o pedido do chat o mostra como criado.
    for (const id of videos) {
      if (seen.has(`artifact:${id}`)) continue;
      seen.add(`artifact:${id}`);
      entities.push({ kind: "artifact", id, operation: "create" });
    }

    await applyTaskEdits(session, output.taskEdits, places, projects);
    await applyArtifactEdits(session, output.artifactEdits, projects);
    take("create");

    await applySeriesEdits(session, output.seriesEdits, places);
    take("update");

    const links = [...tasks.links, ...artifactLinks];
    return { entities: besideTheirTask(entities, links), links };
  }
}

/** Cada artefato novo logo depois da tarefa a que pertence: e nessa ordem que o pedido mostra o que gravou. */
function besideTheirTask(entities: readonly NewEntity[], links: readonly LinkRecord[]): NewEntity[] {
  const taskOf = new Map(links.map((link) => [link.from.id, link.to.id]));
  const present = new Set(entities.filter((entity) => entity.kind === "task").map((entity) => entity.id));
  const owned = (entity: NewEntity) => entity.kind === "artifact" && present.has(taskOf.get(entity.id) ?? "");
  return entities.filter((entity) => !owned(entity)).flatMap((entity) => (entity.kind === "task"
    ? [entity, ...entities.filter((other) => owned(other) && taskOf.get(other.id) === entity.id)]
    : [entity]));
}
