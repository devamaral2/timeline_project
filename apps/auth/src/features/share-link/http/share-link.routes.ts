import { z } from "zod";
import { parseRequest } from "../../../http/validation";
import { authenticatedActor } from "../../../server/guards";
import type { AuthRoute } from "../../../server/routes";
import type { ManageShareLinkUseCase, ResolveShareLinkUseCase } from "../usecases/share-link.usecases";

export interface ShareLinkRouteDependencies {
  readonly manageShareLink: Pick<ManageShareLinkUseCase, "status" | "create" | "revoke">;
  readonly resolveShareLink: Pick<ResolveShareLinkUseCase, "execute">;
}

const resolveBody = z.object({ token: z.string().min(1).max(1024) }).strict();

/** O link da agenda: o dono gera, consulta e revoga; quem tem o segredo descobre de quem ele e. */
export function shareLinkRoutes(dependencies: ShareLinkRouteDependencies): AuthRoute[] {
  return [
    {
      method: "GET",
      path: "/auth/share-link",
      status: 200,
      authentication: "bearer",
      handler: async (request) => dependencies.manageShareLink.status(authenticatedActor(request)),
    },
    {
      method: "POST",
      path: "/auth/share-link",
      status: 201,
      authentication: "bearer",
      handler: async (request) =>
        dependencies.manageShareLink.create(authenticatedActor(request), request.authContext),
    },
    {
      method: "DELETE",
      path: "/auth/share-link",
      status: 204,
      authentication: "bearer",
      handler: async (request) => {
        await dependencies.manageShareLink.revoke(authenticatedActor(request), request.authContext);
      },
    },
    {
      method: "POST",
      path: "/auth/share-link/resolve",
      status: 200,
      handler: async (request) =>
        dependencies.resolveShareLink.execute(parseRequest(resolveBody, request.body).token, request.authContext),
    },
  ];
}
