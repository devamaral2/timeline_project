import { type AuthPublicKeys, type AuthRunClaims, verifyAuthRunToken } from "@repo/runtime/auth-run-token";

/** Com o que o box confere quem chama. */
export interface BoxCredentialOptions {
  /**
   * As chaves publicas do auth (ADR 0061): o box confere o token por execucao que o auth assina, de destino `computer`. Sem elas
   * nenhum token vale.
   */
  authKeys?: AuthPublicKeys;
  /**
   * O dono do box (`AGENT_BOX_OWNER_USER_ID`, ADR 0057). Um token de outro usuario volta 403 mesmo com a assinatura certa: o box de um
   * usuario nunca trabalha para outro. Sem dono, nenhum token vale.
   */
  ownerUserId?: string;
  /** O relogio do token (ms); os testes o fixam. */
  now?: () => number;
}

export type BoxCredential = { claims: AuthRunClaims } | { status: 401 | 403; body: { error: string; message?: string } };

/**
 * Quem chama o box: um token por execucao valido, da pessoa dona e do papel `coder`. A execucao e o projeto vem do token.
 */
export async function checkCredential(authorization: string | undefined, options: BoxCredentialOptions): Promise<BoxCredential> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined;
  const now = (options.now ?? Date.now)();
  const claims = token && options.authKeys ? await verifyAuthRunToken(token, { keys: options.authKeys, destination: "computer", now }) : undefined;
  if (!claims || !options.ownerUserId) return { status: 401, body: { error: "unauthorized" } };
  if (claims.userId !== options.ownerUserId) return { status: 403, body: { error: "not_the_owner", message: "Este box é de outro usuário." } };
  if (claims.role !== "coder") return { status: 403, body: { error: "forbidden", message: "Só o papel coder usa o box." } };
  return { claims };
}
