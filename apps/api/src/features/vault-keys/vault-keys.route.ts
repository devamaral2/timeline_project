import type { VaultDto, VaultEntryDto } from "@repo/contracts/vault";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { VaultKeysUseCase } from "./vault-keys.usecase";

export const listVaultKeysOperation = {
  method: "GET",
  path: "/api/ai/vault",
  status: 200,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export const saveVaultKeyOperation = {
  method: "PUT",
  path: "/api/ai/vault/:name",
  // 202: gravada e na fila; o worker ainda vai conferi-la.
  status: 202,
  authentication: "gateway-session",
  sessionOnly: true,
  secretBody: true,
} as const satisfies ApiRouteOperation;

export const deleteVaultKeyOperation = {
  method: "DELETE",
  path: "/api/ai/vault/:name",
  status: 204,
  authentication: "gateway-session",
  sessionOnly: true,
} as const satisfies ApiRouteOperation;

export function listVaultKeysRoute(vault: VaultKeysUseCase): ApiRoute<VaultDto> {
  return { ...listVaultKeysOperation, handler: ({ actor }) => vault.list(actor.userId) };
}

export function saveVaultKeyRoute(vault: VaultKeysUseCase): ApiRoute<VaultEntryDto<string>> {
  return { ...saveVaultKeyOperation, handler: ({ actor, params, body }) => vault.save(actor.userId, params.name ?? "", body) };
}

export function deleteVaultKeyRoute(vault: VaultKeysUseCase): ApiRoute<void> {
  return { ...deleteVaultKeyOperation, handler: ({ actor, params }) => vault.remove(actor.userId, params.name ?? "") };
}
