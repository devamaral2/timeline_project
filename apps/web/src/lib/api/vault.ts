import { VAULT_NOT_READY_CODE, type VaultDto, type VaultEntryDto } from "@repo/contracts/vault";
import { ApiError } from "./authed-fetch";
import { ApiRequestError, apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const vaultRoutes = {
  listVaultKeys: "GET /api/ai/vault",
  saveVaultKey: "PUT /api/ai/vault/{name}",
  deleteVaultKey: "DELETE /api/ai/vault/{name}",
} as const;

/** O limite de gravacoes do vault foi atingido; `retryAfterSeconds` diz quanto esperar. */
export class VaultRateLimitError extends Error {
  constructor(readonly retryAfterSeconds: number | null) {
    super("vault save limit");
    this.name = "VaultRateLimitError";
  }
}

/** O par do vault nao esta configurado neste ambiente: nada foi gravado. */
export class VaultNotReadyError extends Error {
  constructor() {
    super("vault not ready");
    this.name = "VaultNotReadyError";
  }
}

/** As chaves da pessoa, sem nenhum texto de chave: so os 4 ultimos caracteres e a situacao. */
export function listVaultKeys(): Promise<VaultDto> {
  return apiRequest<VaultDto>("GET", "/api/ai/vault");
}

/**
 * Salva uma chave nova. A API cifra e deixa a conferencia na fila; a chave em uso continua valendo ate a nova ser
 * aceita. O valor nunca vai para o endereco nem para log: so no corpo da requisicao.
 */
export async function saveVaultKey<Name extends string>(name: Name, value: string): Promise<VaultEntryDto<Name>> {
  try {
    return await apiRequest<VaultEntryDto<Name>>("PUT", `/api/ai/vault/${encodeURIComponent(name)}`, { body: { value } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) {
      throw new VaultRateLimitError(error.retryAfterSeconds ?? null);
    }
    if (error instanceof ApiRequestError && error.code === VAULT_NOT_READY_CODE) {
      throw new VaultNotReadyError();
    }
    throw error;
  }
}

/** Apaga a chave em uso e a que esperava conferencia deste servico. */
export function deleteVaultKey(name: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/vault/${encodeURIComponent(name)}`);
}
