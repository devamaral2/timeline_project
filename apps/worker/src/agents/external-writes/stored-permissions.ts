import { CHOSEN_REPOSITORY_OPERATION } from "@repo/contracts/external-writes";
import type { WritePermissionStore } from "@repo/domain";
import { coveredByChoice } from "./catalogs";
import type { WritePermissions } from "./rule";

/**
 * As permissoes gravadas de cada pessoa (ADR 0095), lidas do `app.db` a cada chamada, sem cache. Vale a permissao daquela
 * operacao no destino ou, para a linha "Livre", o repositorio escolhido: ele nunca libera o que o catalogo pergunta.
 */
export function storedPermissions(store: Pick<WritePermissionStore, "holds">): (userId: string) => WritePermissions {
  return (userId) => ({
    allows: (service, operation, target) =>
      store.holds(userId, service, coveredByChoice(service, operation) ? [operation, CHOSEN_REPOSITORY_OPERATION] : [operation], target),
  });
}
