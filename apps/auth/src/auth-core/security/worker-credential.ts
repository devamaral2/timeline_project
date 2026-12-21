import { createPublicKey, type KeyObject, verify as verifySignature } from "node:crypto";

/**
 * A credencial de conta de servico do Kubernetes com que o worker se apresenta na porta interna do auth (ADR 0069). O kubelet
 * projeta um JWT de vida curta assinado pela chave de conta de servico do cluster e o renova no mesmo arquivo. O auth confere a
 * assinatura com o JWKS publico do proprio cluster (sem credencial nem permissao no Kubernetes), a audiencia pedida, a validade,
 * o namespace e o nome da conta de servico.
 */

/** A audiencia propria do auth no volume projetado (`audience: braid-auth` no manifesto). */
export const WORKER_CREDENTIAL_AUDIENCE = "braid-auth";

/** A folga para o relogio de quem assina estar adiantado em relacao ao do auth. */
const CLOCK_SKEW_SECONDS = 30;
/** O intervalo minimo entre duas buscas do JWKS: um `kid` inventado nao vira uma busca por pedido. */
const MIN_REFETCH_MS = 5_000;

const ALGORITHMS: Readonly<Record<string, { hash: string; keyType: "rsa" | "ec" }>> = {
  RS256: { hash: "RSA-SHA256", keyType: "rsa" },
  RS384: { hash: "RSA-SHA384", keyType: "rsa" },
  RS512: { hash: "RSA-SHA512", keyType: "rsa" },
  ES256: { hash: "SHA256", keyType: "ec" },
  ES384: { hash: "SHA384", keyType: "ec" },
  ES512: { hash: "SHA512", keyType: "ec" },
};

export interface WorkerCredentialVerifier {
  /** Confere a credencial inteira; `false` para qualquer coisa que nao vale (nunca lanca por credencial invalida). */
  verify(credential: string): Promise<boolean>;
}

export interface WorkerCredentialVerifierOptions {
  /** Devolve o corpo do JWKS publico do cluster (`/openid/v1/jwks`). */
  fetchJwks: () => Promise<unknown>;
  /** O emissor esperado no `iss` (o issuer de service account do cluster). */
  issuer: string;
  /** O namespace da conta de servico do worker. */
  namespace: string;
  /** O nome da conta de servico do worker. */
  serviceAccount: string;
  audience?: string;
  /** O relogio, em milissegundos; os testes o fixam. */
  now?: () => number;
  minRefetchMs?: number;
}

const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const seconds = (value: unknown): value is number => Number.isSafeInteger(value);
const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function decode(part: string): Buffer | undefined {
  const bytes = Buffer.from(part, "base64url");
  return bytes.toString("base64url") === part ? bytes : undefined;
}

function jsonOf(part: string): Record<string, unknown> | undefined {
  const bytes = decode(part);
  if (!bytes) return undefined;
  try {
    return objectOf(JSON.parse(bytes.toString("utf8")));
  } catch {
    return undefined;
  }
}

function publicKeyOf(jwk: object, expectedType: "rsa" | "ec"): KeyObject | undefined {
  try {
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    return key.asymmetricKeyType === expectedType ? key : undefined;
  } catch {
    return undefined;
  }
}

function audienceIncludes(value: unknown, expected: string): boolean {
  if (typeof value === "string") return value === expected;
  return Array.isArray(value) && value.every(text) && value.includes(expected);
}

/**
 * O conferidor da credencial de conta de servico do Kubernetes. As chaves publicas ficam guardadas; um `kid` desconhecido as
 * busca de novo, no maximo uma vez a cada `minRefetchMs`. Uma falha da busca do JWKS sobe para quem chama: e uma indisponibilidade
 * passageira, diferente de uma credencial invalida.
 */
export function createWorkerCredentialVerifier(options: WorkerCredentialVerifierOptions): WorkerCredentialVerifier {
  const {
    fetchJwks,
    issuer,
    namespace,
    serviceAccount,
    audience = WORKER_CREDENTIAL_AUDIENCE,
    now = Date.now,
    minRefetchMs = MIN_REFETCH_MS,
  } = options;
  const expectedSubject = `system:serviceaccount:${namespace}:${serviceAccount}`;
  let keys = new Map<string, object>();
  let fetchedAt: number | undefined;
  let fetching: Promise<void> | undefined;

  const refetch = (): Promise<void> => {
    fetching ??= (async () => {
      const body = objectOf(await fetchJwks());
      const list = body && Array.isArray(body.keys) ? body.keys : undefined;
      if (!list) throw new Error("JWKS invalido");
      keys = new Map(
        list.flatMap((key: unknown) => {
          const jwk = objectOf(key);
          return text(jwk?.kid) ? [[jwk.kid, jwk as object] as const] : [];
        }),
      );
      fetchedAt = now();
    })().finally(() => {
      fetching = undefined;
    });
    return fetching;
  };

  const keyFor = async (kid: string): Promise<object | null> => {
    const known = keys.get(kid);
    if (known) return known;
    if (fetching) await fetching;
    else if (fetchedAt === undefined || now() - fetchedAt >= minRefetchMs) await refetch();
    return keys.get(kid) ?? null;
  };

  return {
    async verify(credential) {
      const parts = credential.split(".");
      if (parts.length !== 3) return false;
      const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
      const header = jsonOf(headerPart);
      const algorithm = typeof header?.alg === "string" ? ALGORITHMS[header.alg] : undefined;
      if (!header || !algorithm || !text(header.kid) || (header.typ !== undefined && header.typ !== "JWT")) return false;
      const signature = decode(signaturePart);
      const payload = jsonOf(payloadPart);
      if (!signature || !payload) return false;

      const jwk = await keyFor(header.kid);
      if (!jwk) return false;
      const key = publicKeyOf(jwk, algorithm.keyType);
      if (!key) return false;
      let valid = false;
      try {
        // O JWT leva a assinatura de curva eliptica como r||s, e nao no DER que o Node espera por padrao.
        valid = verifySignature(algorithm.hash, Buffer.from(`${headerPart}.${payloadPart}`), { key, dsaEncoding: "ieee-p1363" }, signature);
      } catch {
        return false;
      }
      if (!valid) return false;

      if (payload.iss !== issuer) return false;
      if (!audienceIncludes(payload.aud, audience)) return false;
      if (payload.sub !== expectedSubject) return false;
      const bound = payload["kubernetes.io"] === undefined ? undefined : objectOf(payload["kubernetes.io"]);
      if (payload["kubernetes.io"] !== undefined) {
        const account = objectOf(bound?.serviceaccount);
        if (!bound || bound.namespace !== namespace || account?.name !== serviceAccount) return false;
      }
      const nowSeconds = now() / 1000;
      if (!seconds(payload.exp) || payload.exp <= nowSeconds) return false;
      if (payload.nbf !== undefined && (!seconds(payload.nbf) || payload.nbf > nowSeconds + CLOCK_SKEW_SECONDS)) return false;
      if (payload.iat !== undefined && (!seconds(payload.iat) || payload.iat > nowSeconds + CLOCK_SKEW_SECONDS)) return false;
      return true;
    },
  };
}
