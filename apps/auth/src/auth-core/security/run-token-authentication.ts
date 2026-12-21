import { AUTH_RUN_TOKEN_TYPE, type AuthRunClaims, verifyAuthRunToken } from "@repo/runtime/auth-run-token";
import { AuthenticationFailedError } from "../../common/errors";
import type { SigningKeyService } from "./signing-key.service";

/**
 * O token por execucao (ADR 0061) apresentado no gateway. So o do destino "MCP do app" entra: ele age como a pessoa da execucao,
 * no `/mcp` e nas rotas da chave de acesso. O do computador e recusado aqui.
 */

/** Se o bearer diz ser um token por execucao (o `typ` do cabecalho). Quem o confere e `authenticateRunToken`. */
export function looksLikeRunToken(token: string): boolean {
  try {
    const header = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString()) as { typ?: unknown } | null;
    return header?.typ === AUTH_RUN_TOKEN_TYPE;
  } catch {
    return false;
  }
}

/** Assinatura, destino e validade. Se a pessoa continua ativa, quem confere e a autorizacao, a cada pedido. */
export async function authenticateRunToken(
  token: string,
  dependencies: { keys: Pick<SigningKeyService, "publicKeyFor">; now?: number },
): Promise<AuthRunClaims> {
  const claims = await verifyAuthRunToken(token, { keys: dependencies.keys, destination: "app-mcp", now: dependencies.now });
  if (!claims) throw new AuthenticationFailedError("invalid, expired or wrong-destination run token");
  return claims;
}
