import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createWorkerCredentialVerifier } from "./worker-credential";

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("a credencial do worker assinada com curva eliptica (ADR 0069)", () => {
  it.each([
    ["ES256", "P-256", "SHA256"],
    ["ES384", "P-384", "SHA384"],
  ])("aceita %s, a assinatura no formato do JWT", async (alg, namedCurve, hash) => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve });
    const verifier = createWorkerCredentialVerifier({
      fetchJwks: async () => ({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "ec" }] }),
      issuer: "https://cluster.test",
      namespace: "braid",
      serviceAccount: "braid-worker",
    });
    const claims = {
      iss: "https://cluster.test",
      aud: ["braid-auth"],
      sub: "system:serviceaccount:braid:braid-worker",
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const input = `${encode({ alg, kid: "ec" })}.${encode(claims)}`;
    const signature = sign(hash, Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");

    expect(await verifier.verify(`${input}.${signature}`)).toBe(true);
    expect(await verifier.verify(`${encode({ alg, kid: "ec" })}.${encode({ ...claims, aud: ["outra"] })}.${signature}`)).toBe(false);
  });
});
