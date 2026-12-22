import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { AUTH_BOX_REQUEST_TYPE, BOX_REQUEST_AUDIENCE, BOX_REQUEST_HEADER } from "@repo/runtime/auth-box-request";
import { afterEach, describe, expect, it } from "vitest";
import { createBoxControllerServer } from "./server";
import { FakeComputerHost } from "./testing/fake-computer-host";

/** O pedido que o auth assina (ADR 0061): o controlador age so sobre a pessoa e a operacao assinadas. */
const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const service of open.splice(0)) await service.close();
});

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const keys = { publicKeyFor: async (kid: string) => (kid === "k1" ? publicKey.export({ format: "jwk" }) : null) };
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

function signed(claims: { sub?: string; op?: string; aud?: string; exp?: number; typ?: string; key?: KeyObject } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: claims.sub ?? "user-a", op: claims.op ?? "wake", aud: claims.aud ?? BOX_REQUEST_AUDIENCE, iat: now - 1, exp: claims.exp ?? now + 30, jti: "j" };
  const input = `${part({ alg: "EdDSA", typ: claims.typ ?? AUTH_BOX_REQUEST_TYPE, kid: "k1" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), claims.key ?? privateKey).toString("base64url")}`;
}

async function start(options: { authKeys?: typeof keys } = { authKeys: keys }) {
  const host = new FakeComputerHost();
  const service = createBoxControllerServer({ computers: host, revision: "rev-1", ...options });
  open.push(service);
  return { url: `http://127.0.0.1:${await service.listen()}`, host };
}

const post = (url: string, operation: string, userId: string, headers: Record<string, string>) =>
  fetch(`${url}/v1/boxes/${operation}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ userId }) });
const withSignature = (token: string) => ({ [BOX_REQUEST_HEADER]: token });

describe("o pedido assinado pelo auth", () => {
  it("atende sem o token antigo, na pessoa e na operacao assinadas", async () => {
    const { url, host } = await start();

    expect((await post(url, "wake", "user-a", withSignature(signed()))).status).toBe(200);
    expect(host.computers.get("user-a")?.on).toBe(true);
    expect((await post(url, "pause", "user-a", withSignature(signed({ op: "pause" })))).status).toBe(200);
    expect(host.computers.get("user-a")?.on).toBe(false);
  });

  it.each([
    ["sem assinatura valida (outra chave)", () => signed({ key: generateKeyPairSync("ed25519").privateKey })],
    ["vencido", () => signed({ exp: Math.floor(Date.now() / 1000) })],
    ["feito para outro destino", () => signed({ aud: "computer" })],
    ["um token por execucao", () => signed({ typ: "run+jwt" })],
    ["lixo", () => "nao-e-um-token"],
  ])("recusa um pedido %s, mesmo com uma credencial antiga junto", async (_name, token) => {
    const { url, host } = await start();

    expect((await post(url, "wake", "user-a", withSignature(token()))).status).toBe(401);
    expect((await post(url, "wake", "user-a", { ...withSignature(token()), authorization: `Bearer ${"t".repeat(40)}` })).status).toBe(401);
    expect(host.computers.size).toBe(0);
  });

  it("recusa pessoa ou estado diferentes do que foi assinado, mesmo com uma credencial antiga junto", async () => {
    const { url, host } = await start();
    const bearer = { authorization: `Bearer ${"t".repeat(40)}` };

    for (const headers of [withSignature(signed()), { ...withSignature(signed()), ...bearer }]) {
      expect((await post(url, "wake", "user-b", headers)).status).toBe(403);
      expect((await post(url, "delete", "user-a", headers)).status).toBe(403);
    }
    expect(host.computers.size).toBe(0);
  });

  it("sem assinatura, nenhuma credencial antiga vale", async () => {
    const { url, host } = await start();

    expect((await post(url, "ensure", "user-a", { authorization: `Bearer ${"t".repeat(40)}` })).status).toBe(401);
    expect((await post(url, "ensure", "user-a", {})).status).toBe(401);
    expect(host.computers.size).toBe(0);
  });

  it("sem as chaves do auth configuradas, a assinatura nao abre nada", async () => {
    const { url, host } = await start({});

    expect((await post(url, "wake", "user-a", withSignature(signed()))).status).toBe(401);
    expect((await post(url, "wake", "user-a", { ...withSignature(signed()), authorization: `Bearer ${"t".repeat(40)}` })).status).toBe(401);
    expect(host.computers.size).toBe(0);
  });
});
