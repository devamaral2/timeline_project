import { ACCESS_KEY_PREFIX } from "@repo/contracts/access-key";

/**
 * Chave de acesso (ADR 0060): a credencial que a pessoa cria para o agente dela. Vale o papel dela, a cada pedido, so nas
 * rotas de `ACCESS_KEY_ROUTES`. Mora na tabela das chaves de dispositivo, mas nao e uma delas.
 */
export function looksLikeAccessKey(token: string): boolean {
  return token.startsWith(ACCESS_KEY_PREFIX);
}

/** Quem a chave representa depois de validada. */
export interface AccessKeyIdentity {
  keyId: string;
  userId: string;
}
