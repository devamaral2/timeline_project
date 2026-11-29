/**
 * O que o visitante com o link da agenda nao ve (ADR 0027): as tarefas de agente, que guardam os pedidos e as
 * conversas com a IA, e os artefatos que sao a configuracao do agente.
 */
const PRIVATE_ARTIFACT_TYPES: readonly string[] = ["router", "skill", "agent"];

export const isSharedTask = (task: { actor: string }): boolean => task.actor === "human";

export const isSharedArtifactType = (type: string): boolean => !PRIVATE_ARTIFACT_TYPES.includes(type);
