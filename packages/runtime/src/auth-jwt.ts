import { createPublicKey, type KeyObject, verify as verifySignature } from "node:crypto";

/**
 * A leitura de um JWT EdDSA assinado pelo auth (ADR 0061), comum ao token por execucao (`auth-run-token`) e ao pedido de computador
 * (`auth-box-request`). Interno do pacote: cada um exporta o proprio conferidor, com o proprio `typ` e os proprios campos.
 */

const HEADER_KEYS = ["alg", "typ", "kid"] as const;

/** De onde saem as chaves publicas do auth. O `SigningKeyService` do proprio auth tambem satisfaz esta porta. */
export interface AuthPublicKeys {
  publicKeyFor(kid: string): Promise<object | null | undefined>;
}

export const text = (value: unknown): value is string => typeof value === "string" && value !== "";
export const seconds = (value: unknown): value is number => Number.isSafeInteger(value);

function decode(part: string): Buffer | undefined {
  const bytes = Buffer.from(part, "base64url");
  return bytes.toString("base64url") === part ? bytes : undefined;
}

/** O objeto JSON de uma parte do token, so com as chaves esperadas, todas presentes. */
function objectOf(part: string, keys: readonly string[]): Record<string, unknown> | undefined {
  const bytes = decode(part);
  if (!bytes) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const present = Object.keys(value);
  if (present.length !== keys.length || !keys.every((key) => present.includes(key))) return undefined;
  return value as Record<string, unknown>;
}

function publicKeyOf(jwk: object): KeyObject | undefined {
  try {
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    return key.asymmetricKeyType === "ed25519" ? key : undefined;
  } catch {
    return undefined;
  }
}

/**
 * O conteudo de um token do `type` pedido cuja assinatura fecha com a chave publica do `kid` dele, so com os `fields` esperados.
 * `undefined` para qualquer outra coisa; o que os campos dizem quem chama confere.
 */
export async function signedPayload(
  token: string,
  expected: { type: string; keys: AuthPublicKeys; fields: readonly string[] },
): Promise<Record<string, unknown> | undefined> {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = objectOf(headerPart, HEADER_KEYS);
  if (header?.alg !== "EdDSA" || header.typ !== expected.type || !text(header.kid)) return undefined;
  const signature = decode(signaturePart);
  if (!signature) return undefined;

  const jwk = await expected.keys.publicKeyFor(header.kid);
  const key = jwk ? publicKeyOf(jwk) : undefined;
  if (!key || !verifySignature(null, Buffer.from(`${headerPart}.${payloadPart}`), key, signature)) return undefined;
  return objectOf(payloadPart, expected.fields);
}
