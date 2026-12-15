import { setArtifactBookmarkInputSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { BadRequestError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { SetArtifactBookmarkUseCase } from "./set-artifact-bookmark.usecase";

export const setArtifactBookmarkOperation = {
  method: "PUT",
  path: "/api/artifacts/:artifactId/bookmark",
  status: 204,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `PUT /api/artifacts/:artifactId/bookmark`: o artefato do dono entra em Salvos (`bookmarked: true`) ou sai (`false`). */
export function setArtifactBookmarkRoute(setArtifactBookmark: SetArtifactBookmarkUseCase): ApiRoute {
  return {
    ...setArtifactBookmarkOperation,
    handler: async ({ params, body, actor }) => {
      const parsed = setArtifactBookmarkInputSchema.safeParse(body);
      if (!parsed.success) throw new BadRequestError(z.prettifyError(parsed.error));
      await setArtifactBookmark.execute({ artifactId: params.artifactId as string, bookmarked: parsed.data.bookmarked }, actor);
    },
  };
}
