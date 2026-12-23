import type { CreateArtifactRequest } from "@repo/contracts";
import { artifactModelOf } from "@repo/domain";
import { assertArtifactRequest } from "../../api-core/http-input-validation";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { CreateArtifactUseCase } from "./create-artifact.usecase";
import { DOCUMENT_CHARS, FOOD_TEXT_CHARS, LONG_TEXT_CHARS } from "../../http/input-limits";

export const createArtifactOperation = {
  method: "POST",
  path: "/api/artifacts",
  status: 201,
  authentication: "gateway-session",
  inputLimits: { text: { description: LONG_TEXT_CHARS, inputText: FOOD_TEXT_CHARS, body: DOCUMENT_CHARS } },
  idempotent: true,
} as const satisfies ApiRouteOperation;

/**
 * Quem escreveu, quando e um modelo do chat que cria pelo MCP: os cabecalhos do turno. So rotulam o artefato de quem
 * pede; o corpo nao os aceita.
 */
const MODEL_PROVIDER_HEADER = "x-braid-model-provider";
const MODEL_HEADER = "x-braid-model";

/** `POST /api/artifacts`: o artefato e as tarefas em que ele ja nasce aparecendo entram juntos. */
export function createArtifactRoute(createArtifact: CreateArtifactUseCase): ApiRoute {
  return {
    ...createArtifactOperation,
    handler: ({ body, actor, headers }) => {
      assertArtifactRequest(body as Record<string, unknown>, true);
      const writer = artifactModelOf(headers[MODEL_PROVIDER_HEADER], headers[MODEL_HEADER]);
      return createArtifact.execute(body as CreateArtifactRequest, actor, writer, actor.runId);
    },
  };
}
