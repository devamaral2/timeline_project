import { repositoryConfirmationInputSchema, chosenRepositoriesSchema, chosenRepositorySchema, externalWritePermissionsSchema } from "@repo/contracts/schemas";
import { type ChosenRepositoryDto, type ExternalWritePermissionDto, PUBLIC_REPOSITORY_CODE, UNKNOWN_REPOSITORY_VISIBILITY_CODE } from "@repo/contracts/external-writes";
import type { FakeArea, FakeStore } from ".";

/** Área do que o agente faz sem perguntar no GitHub: os repositórios em que o agente trabalha sozinho (`/api/ai/repositories`) e as permissões dadas (`/api/ai/permissions`). */

const TABLE = "external-repositories";
const CHOSEN_AT = "2026-12-26T12:00:00.000Z";
const PERMISSIONS = "external-permissions";
const keyOf = ({ service, operation, target }: { service: string; operation: string; target: string }) => `${service}/${operation}/${target}`;

export interface RepositoriesSeed {
  chosen?: Array<Partial<ChosenRepositoryDto> & { repository: string }>;
  /** Os que o GitHub mostra como públicos. */
  public?: readonly string[];
  /** Os que não dá para conferir. */
  unknown?: readonly string[];
  /** O que a pessoa marcou como "sempre permitir". */
  permissions?: Array<Partial<ExternalWritePermissionDto> & Pick<ExternalWritePermissionDto, "operation" | "target" | "action">>;
}

export function repositoriesArea(seed: RepositoriesSeed = {}): FakeArea {
  const rows = (store: FakeStore) => {
    const table = store.table<ChosenRepositoryDto>(TABLE);
    if (!store.table<boolean>(`${TABLE}:seeded`).has(TABLE)) {
      store.table<boolean>(`${TABLE}:seeded`).set(TABLE, true);
      for (const row of seed.chosen ?? []) table.set(row.repository, { public: false, createdAt: CHOSEN_AT, ...row });
    }
    return table;
  };
  const permissions = (store: FakeStore) => {
    const table = store.table<ExternalWritePermissionDto>(PERMISSIONS);
    if (!store.table<boolean>(`${PERMISSIONS}:seeded`).has(PERMISSIONS)) {
      store.table<boolean>(`${PERMISSIONS}:seeded`).set(PERMISSIONS, true);
      for (const row of seed.permissions ?? []) {
        const full = { service: "github", public: false, createdAt: CHOSEN_AT, freeLine: false, ...row };
        table.set(keyOf(full), full);
      }
    }
    return table;
  };
  return {
    name: "repositórios do agente",
    routes: [
      {
        method: "GET", path: "/api/ai/permissions", output: externalWritePermissionsSchema,
        handle: (_request, store) => ({ status: 200, body: { permissions: [...permissions(store).values()] } }),
      },
      {
        method: "DELETE", path: "/api/ai/permissions/:service/:operation/:owner/:repo",
        handle: ({ params }, store) => {
          permissions(store).delete(`${params.service}/${params.operation}/${params.owner}/${params.repo}`);
          return { status: 204 };
        },
      },
      {
        method: "GET", path: "/api/ai/repositories", output: chosenRepositoriesSchema,
        handle: (_request, store) => ({ status: 200, body: { repositories: [...rows(store).values()] } }),
      },
      {
        method: "PUT", path: "/api/ai/repositories/:owner/:repo", input: repositoryConfirmationInputSchema, output: chosenRepositorySchema,
        handle: ({ params, body }, store) => {
          const repository = `${params.owner}/${params.repo}`.toLowerCase();
          const { confirmed } = body as { confirmed?: boolean };
          const isPublic = seed.public?.includes(repository) ?? false;
          const unknown = seed.unknown?.includes(repository) ?? false;
          if (!confirmed && isPublic) return { status: 409, code: PUBLIC_REPOSITORY_CODE };
          if (!confirmed && unknown) return { status: 409, code: UNKNOWN_REPOSITORY_VISIBILITY_CODE };
          const chosen = { repository, public: unknown ? null : isPublic, createdAt: CHOSEN_AT };
          rows(store).set(repository, chosen);
          return { status: 200, body: chosen };
        },
      },
      {
        method: "DELETE", path: "/api/ai/repositories/:owner/:repo",
        handle: ({ params }, store) => {
          rows(store).delete(`${params.owner}/${params.repo}`.toLowerCase());
          return { status: 204 };
        },
      },
    ],
  };
}
