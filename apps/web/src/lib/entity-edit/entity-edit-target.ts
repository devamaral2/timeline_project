import type { ArtifactType, RequestEditEntityType } from "@repo/contracts";
import { isFreeTextArtifactType } from "@repo/contracts/artifact-types";

/**
 * O que a barra de edição com IA diz que vai editar: "Peça uma mudança nesta nota" (o "n" vem do campo).
 * As chaves são o conjunto que `POST /api/requests/edit` aceita.
 */
export const EDIT_TARGET_LABELS: Record<RequestEditEntityType, string> = {
  task: "esta tarefa",
  artifact: "esta nota",
  food_artifact: "esta refeição",
  sleep_artifact: "esta nota de sono",
  training_artifact: "este treino",
  skill_artifact: "esta skill",
  agent_artifact: "este agente",
};

/**
 * O comando que abre a escolha do modelo nos campos do Hermes (o detalhe e o chat), que não mostram o modelo: `/model`
 * sozinho no campo, sem diferença de caixa. Ele não vira pedido. `/modelo` é outro comando, o do modo modelo do chat.
 */
export function isModelCommand(text: string): boolean {
  return /^\/model$/i.test(text.trim());
}

/**
 * O tipo que a barra envia para um artefato aberto. `null` quando a barra não se mostra: artefato global (catálogo,
 * sem edição pelo app), roteador (o JEV o gerencia), exercício (só existe no catálogo global) e os treinos do
 * relógio (quem escreve é o `save_workout`, ADR 0035) e os registros dos tipos da pessoa (mudam pelo chat, ADR 0074).
 */
export function editEntityTypeOfArtifact(artifact: { type: ArtifactType; global: boolean }): RequestEditEntityType | null {
  if (artifact.global) return null;
  const { type } = artifact;
  if (isFreeTextArtifactType(type)) return "artifact";
  switch (type) {
    case "food": return "food_artifact";
    case "sleep": return "sleep_artifact";
    case "training": return "training_artifact";
    case "skill": return "skill_artifact";
    case "agent": return "agent_artifact";
    case "router":
    case "workout":
    case "walking_running":
    case "treadmill":
    case "free_training":
    case "custom":
      return null;
  }
}
