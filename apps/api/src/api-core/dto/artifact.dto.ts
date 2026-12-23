import type { Artifact, ProjectRef } from "@repo/domain";
import type { ArtifactTaskLink } from "@repo/domain";
import type { ArtifactDto, ArtifactTaskLinkDto } from "@repo/contracts";
import { toProjectDto } from "./project.dto";

export function toArtifactTaskLinkDto(link: ArtifactTaskLink): ArtifactTaskLinkDto {
  return {
    taskId: link.taskId,
    relation: link.relation,
    name: link.name,
    actor: "human", // o fio guarda o campo (clientes publicados o exigem); so ha tarefa de pessoa
    kind: link.kind,
    origin: link.origin,
    ...(link.startedAt ? { startedAt: link.startedAt.toISOString() } : {}),
    ...(link.estimatedFinishAt ? { estimatedFinishAt: link.estimatedFinishAt.toISOString() } : {}),
  };
}

/**
 * `tasks`: onde o artefato aparece. `project`: o projeto dele. Os dois ficam de fora nos artefatos que viajam dentro de
 * uma tarefa ou da resposta do agente; o global nao tem projeto.
 */
export function toArtifactDto(artifact: Artifact, tasks?: readonly ArtifactTaskLink[], project?: ProjectRef): ArtifactDto {
  const type = artifact.customType;
  return {
    id: artifact.id,
    name: artifact.name,
    type: artifact.type,
    schemaVersion: artifact.schemaVersion,
    data: artifact.data,
    ...(type ? { customType: { id: type.id, name: type.name, icon: type.icon, hue: type.hue } } : {}),
    ...(artifact.model ? { model: { ...artifact.model } } : {}),
    ...(artifact.createdByRunId ? { createdByRunId: artifact.createdByRunId } : {}),
    global: artifact.isGlobal,
    derived: artifact.derived,
    ...(tasks ? { tasks: tasks.map(toArtifactTaskLinkDto) } : {}),
    ...(project ? { project: toProjectDto(project) } : {}),
    tags: artifact.tags,
    origin: artifact.origin,
    revision: artifact.revision,
    createdAt: artifact.createdAt.toISOString(),
    updatedAt: artifact.updatedAt.toISOString(),
    ...(artifact.bookmarkedAt ? { bookmarkedAt: artifact.bookmarkedAt.toISOString() } : {}),
  } as ArtifactDto;
}
