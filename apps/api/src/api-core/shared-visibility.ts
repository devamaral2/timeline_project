/**
 * O que o visitante com o link da agenda nao ve (ADR 0027): as tarefas de agente, que guardam os pedidos e as
 * conversas com a IA, os artefatos que sao a configuracao do agente e o trajeto do GPS dos treinos.
 */
import { isWorkoutSessionArtifact } from "@repo/contracts/artifact-types";

const PRIVATE_ARTIFACT_TYPES: readonly string[] = ["router", "skill", "agent"];

export const isSharedTask = (task: { actor: string }): boolean => task.actor === "human";

export const isSharedArtifactType = (type: string): boolean => !PRIVATE_ARTIFACT_TYPES.includes(type);

/** O trajeto costuma comecar e terminar na casa do dono: o visitante ve o treino sem ele (ADR 0035). */
export function withoutRoute<T extends { type: string; data: unknown }>(artifact: T): T {
  if (!isWorkoutSessionArtifact({ type: artifact.type })) return artifact;
  const { route: _route, ...data } = artifact.data as Record<string, unknown>;
  return { ...artifact, data };
}
