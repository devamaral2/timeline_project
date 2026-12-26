import { CHOSEN_REPOSITORY_OPERATION } from "@repo/contracts/external-writes";
import type { WritePermissionStore } from "@repo/domain";
import { coveredByChoice } from "./catalogs";
import type { WritePermissions } from "./rule";

/**
 * As permissoes gravadas de cada pessoa (ADR 0095), lidas do `app.db` a cada chamada, sem cache. Vale a permissao daquela
 * operacao no destino ("sempre permitir") ou, para a linha "Livre", o repositorio escolhido: ele nunca libera o que o
 * catalogo pergunta.
 */
export function storedPermissions(store: Pick<WritePermissionStore, "holds">): (userId: string) => WritePermissions {
  return (userId) => ({
    async allows(service, operation, target) {
      if (await store.holds(userId, service, [operation], target)) return "permission";
      return coveredByChoice(service, operation) && (await store.holds(userId, service, [CHOSEN_REPOSITORY_OPERATION], target)) ? "rule" : false;
    },
  });
}
