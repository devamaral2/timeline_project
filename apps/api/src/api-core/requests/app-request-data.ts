import type { ArtifactType, LocalMachineDto } from "@repo/contracts";
import { listMachines, type ArtifactRepository, type CreatedByRunQuery, type MachineStore, type ProjectQuery, type TaskRepository } from "@repo/domain";
import { toProjectDto } from "../dto/project.dto";
import type { EntityDescription, EntityRef, RequestAppData } from "./compat";
import { entityKey } from "./compat/ports";

/**
 * O que o modelo de leitura dos pedidos le do `app.db` (S19): o projeto, o que a execucao criou e o nome das entidades que
 * ela tocou. Sao so consultas ja existentes do dominio, juntadas aqui na aplicacao (nao ha `JOIN` entre os bancos).
 */
export class DomainRequestAppData implements RequestAppData {
  constructor(
    private readonly projects: Pick<ProjectQuery, "list">,
    private readonly createdBy: CreatedByRunQuery,
    private readonly tasks: Pick<TaskRepository, "findByIds">,
    private readonly artifacts: Pick<ArtifactRepository, "findByIds">,
    private readonly machines: Pick<MachineStore, "list">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** O computador da conversa `local-model`: o nome e se esta ligado, so se e da pessoa. */
  async machine(userId: string, machineId: string): Promise<LocalMachineDto | undefined> {
    const found = (await listMachines(this.machines as MachineStore, userId, this.clock())).find((machine) => machine.id === machineId);
    return found ? { id: found.id, name: found.name, online: found.online } : undefined;
  }

  /** O projeto da conversa; sem projeto, ou com um que ja nao existe, o pessoal do usuario (todo pedido tem um). */
  async project(userId: string, projectId: string | null) {
    const catalog = await this.projects.list(userId);
    const project = (projectId === null ? undefined : catalog.find((candidate) => candidate.id === projectId))
      ?? catalog.find((candidate) => candidate.personal);
    if (!project) throw new Error(`User ${userId} has no personal project`);
    return toProjectDto(project);
  }

  async createdByRun(userId: string, runId: string): Promise<{ tasks: string[]; artifacts: string[] }> {
    const [tasks, artifacts] = await Promise.all([this.createdBy.taskIdsOf(userId, runId), this.createdBy.artifactIdsOf(userId, runId)]);
    return { tasks, artifacts };
  }

  /** O nome de hoje. As consultas do dominio nao filtram por usuario: o que e de outro nao entra no mapa. */
  async describe(userId: string, refs: readonly EntityRef[]): Promise<Map<string, EntityDescription>> {
    const described = new Map<string, EntityDescription>();
    const ids = (kind: EntityRef["kind"]) => [...new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id))];
    const [tasks, artifacts] = await Promise.all([
      ids("task").length > 0 ? this.tasks.findByIds(ids("task")) : [],
      ids("artifact").length > 0 ? this.artifacts.findByIds(ids("artifact")) : [],
    ]);
    for (const task of tasks) {
      if (task.userId === userId) described.set(entityKey({ kind: "task", id: task.id }), { name: task.name });
    }
    for (const artifact of artifacts) {
      if (artifact.userId === userId) {
        described.set(entityKey({ kind: "artifact", id: artifact.id }), { name: artifact.name, artifactType: artifact.type as ArtifactType });
      }
    }
    return described;
  }
}
