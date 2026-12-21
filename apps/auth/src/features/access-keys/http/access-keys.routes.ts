import { ACCESS_KEY_NAME_MAX_LENGTH } from "@repo/contracts/access-key";
import { z } from "zod";
import { parseRequest } from "../../../http/validation";
import { authenticatedActor } from "../../../server/guards";
import type { AuthRoute } from "../../../server/routes";
import type { ManageAccessKeysUseCase } from "../usecases/access-keys.usecases";

export interface AccessKeyRouteDependencies {
  readonly manageAccessKeys: Pick<ManageAccessKeysUseCase, "list" | "create" | "revoke">;
}

const createBody = z
  .object({
    name: z.string().trim().min(1).max(ACCESS_KEY_NAME_MAX_LENGTH),
    expiresAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

/** As chaves de acesso da pessoa: criar, listar e revogar, so com sessao. */
export function accessKeyRoutes(dependencies: AccessKeyRouteDependencies): AuthRoute[] {
  return [
    {
      method: "GET",
      path: "/auth/access-keys",
      status: 200,
      authentication: "bearer",
      handler: async (request) => dependencies.manageAccessKeys.list(authenticatedActor(request)),
    },
    {
      method: "POST",
      path: "/auth/access-keys",
      status: 201,
      authentication: "bearer",
      handler: async (request) => {
        const { name, expiresAt } = parseRequest(createBody, request.body);
        return dependencies.manageAccessKeys.create(
          authenticatedActor(request),
          { name, ...(expiresAt ? { expiresAt: new Date(expiresAt) } : {}) },
          request.authContext,
        );
      },
    },
    {
      method: "DELETE",
      path: "/auth/access-keys/:keyId",
      status: 204,
      authentication: "bearer",
      handler: async (request) => {
        const { keyId } = request.params as { keyId: string };
        await dependencies.manageAccessKeys.revoke(authenticatedActor(request), keyId, request.authContext);
      },
    },
  ];
}
