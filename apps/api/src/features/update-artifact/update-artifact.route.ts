import type { UpdateArtifactRequest } from "@repo/contracts";
import { assertArtifactRequest, assertExpectedRevision } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { UpdateArtifactUseCase } from "./update-artifact.usecase";
import { DOCUMENT_CHARS, FOOD_TEXT_CHARS, LONG_TEXT_CHARS } from "../../http/input-limits";

export const updateArtifactOperation = {
  method: "PATCH",
  path: "/api/artifacts/:artifactId",
  status: 204,
  authentication: "gateway-session",
  inputLimits: { text: { description: LONG_TEXT_CHARS, inputText: FOOD_TEXT_CHARS, body: DOCUMENT_CHARS } },
  // A retomada de uma execucao do agente repete a chamada com a mesma revisao: a chave devolve o primeiro resultado (ADR 0053).
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** `PATCH /api/artifacts/:artifactId`: conteudo e tarefas em que aparece mudam numa transacao so. */
export function updateArtifactRoute(updateArtifact: UpdateArtifactUseCase): ApiRoute {
  return {
    ...updateArtifactOperation,
    handler: async ({ params, body, actor }) => {
      assertArtifactRequest(body as Record<string, unknown>, false);
      assertExpectedRevision(body as { expectedRevision?: unknown });
      await updateArtifact.execute(
        { ...(body as Omit<UpdateArtifactRequest, "artifactId">), artifactId: params.artifactId as string } as UpdateArtifactRequest,
        actor,
      );
    },
  };
}
