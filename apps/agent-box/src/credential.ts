import { type AuthPublicKeys, verifyAuthRunToken } from "@repo/runtime/auth-run-token";
import { type RunTokenClaims, verifyRunToken } from "@repo/runtime/run-token";

/** Com o que o box confere quem chama. */
export interface BoxCredentialOptions {
  /**
   * As chaves publicas do auth (ADR 0061): o box confere o token por execucao que o auth assina, de destino `computer`. Sem elas so
   * o token anterior vale.
   */
  authKeys?: AuthPublicKeys;
  /** A credencial anterior: o segredo deste box (`AGENT_BOX_TOKEN_SECRET`), com que o worker assina. Aceita ate ela sair. */
  tokenSecret?: string;
  /**
   * O dono do box (`AGENT_BOX_OWNER_USER_ID`, ADR 0057). Um token de outro usuario volta 403 mesmo com a assinatura certa: o box de um
   * usuario nunca trabalha para outro. Sem dono, nenhum token vale.
   */
  ownerUserId?: string;
  /** O relogio do token (ms); os testes o fixam. */
  now?: () => number;
}

export type BoxCredential = { claims: RunTokenClaims } | { status: 401 | 403; body: { error: string; message?: string } };

/** O token antigo comeca pela versao (`v1.`); o do auth e um JWT, que nunca comeca assim. */
const OLD_TOKEN_PREFIX = "v1.";

/**
 * Quem chama o box: um token por execucao valido, da pessoa dona e do papel `coder`. A execucao e o projeto vem do token.
 */
export async function checkCredential(authorization: string | undefined, options: BoxCredentialOptions): Promise<BoxCredential> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined;
  const now = (options.now ?? Date.now)();
  let claims: RunTokenClaims | undefined;
  if (token?.startsWith(OLD_TOKEN_PREFIX)) claims = verifyRunToken(token, options.tokenSecret, now);
  else if (token && options.authKeys) claims = await verifyAuthRunToken(token, { keys: options.authKeys, destination: "computer", now });
  if (!claims || !options.ownerUserId) return { status: 401, body: { error: "unauthorized" } };
  if (claims.userId !== options.ownerUserId) return { status: 403, body: { error: "not_the_owner", message: "Este box é de outro usuário." } };
  if (claims.role !== "coder") return { status: 403, body: { error: "forbidden", message: "Só o papel coder usa o box." } };
  return { claims };
}
