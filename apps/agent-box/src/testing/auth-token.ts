import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { AUTH_RUN_TOKEN_TYPE, type AuthPublicKeys, createAuthPublicKeys } from "@repo/runtime/auth-run-token";

/**
 * SO PARA TESTES: um auth de mentira que assina o token por execucao (ADR 0061) e publica o JWKS que o box confere.
 */
export interface TestAuth {
  keys: AuthPublicKeys;
  token(input?: {
    userId?: string;
    runId?: string;
    projectId?: string | null;
    role?: string;
    aud?: string;
    iat?: number;
    exp?: number;
    typ?: string;
    privateKey?: KeyObject;
  }): string;
}

export function testAuth(options: { now?: () => number; kid?: string } = {}): TestAuth {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const kid = options.kid ?? "k1";
  const jwk = { ...publicKey.export({ format: "jwk" }), kid };
  const keys = createAuthPublicKeys({ fetchJwks: async () => ({ keys: [jwk] }), ...(options.now ? { now: options.now } : {}) });
  return {
    keys,
    token(input = {}) {
      const nowMs = (options.now ?? Date.now)();
      const nowSec = Math.floor(nowMs / 1000);
      const iat = input.iat ?? nowSec;
      const payload = {
        sub: input.userId ?? "u-1",
        run: input.runId ?? "run-1",
        role: input.role ?? "coder",
        prj: input.projectId === undefined ? "proj-a" : input.projectId,
        aud: input.aud ?? "computer",
        iat,
        exp: input.exp ?? nowSec + 3600,
        jti: "j-1",
      };
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const head = part({ alg: "EdDSA", typ: input.typ ?? AUTH_RUN_TOKEN_TYPE, kid });
      const body = part(payload);
      const input_ = `${head}.${body}`;
      return `${input_}.${sign(null, Buffer.from(input_), input.privateKey ?? privateKey).toString("base64url")}`;
    },
  };
}
