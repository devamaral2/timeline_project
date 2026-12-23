import { createHash } from "node:crypto";
import type { ArtifactDto } from "@repo/contracts";
import { HttpError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { GetArtifactUseCase } from "./get-artifact.usecase";

export const getArtifactOperation = {
  method: "GET",
  path: "/api/artifacts/:artifactId",
  status: 200,
  authentication: "gateway-session",
  sharedRead: true,
} as const satisfies ApiRouteOperation;

/** `GET /api/artifacts/:artifactId`: um artefato global e de todos; os demais, so do dono. */
export function getArtifactRoute(getArtifact: GetArtifactUseCase): ApiRoute<ArtifactDto> {
  return {
    ...getArtifactOperation,
    handler: async ({ params, actor }): Promise<ArtifactDto> => {
      const artifact = await getArtifact.execute({ artifactId: params.artifactId as string }, actor);
      if (!artifact) throw new HttpError(404, "Artifact not found");
      return artifact;
    },
    // Do corpo inteiro, e nao da revisao do artefato: a tela tambem muda com o layout do tipo, com a noite anterior e com as
    // tarefas ligadas, e nenhum deles mexe na revisao (ADR 0074).
    entityTag: (artifact) => createHash("sha256").update(JSON.stringify(artifact)).digest("base64url"),
    // Sono e saude nao ficam gravados no computador, nem depois de sair da conta.
    noStore: true,
  };
}
