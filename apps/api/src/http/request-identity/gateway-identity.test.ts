import { describe, expect, test } from "vitest";
import { verifyAuthBadge } from "@repo/runtime/auth-badge";
import { HttpError } from "../../common/http-errors";
import { badgeFor, testAuthKeys, type TestIdentity } from "../../testing/auth-badges";
import { authenticateRequest, type ReceivedRequest, verifyBadge } from "./gateway-identity";

const REQUEST = { method: "GET", url: "/api/tasks" };

/** O que a API faz com um pedido: confere o cracha e aplica a politica da rota. */
async function authenticate(identity: TestIdentity, authentication: Parameters<typeof authenticateRequest>[0], options?: Parameters<typeof authenticateRequest>[2]) {
  const request: ReceivedRequest = { ...REQUEST, headers: { "x-auth-badge": badgeFor(identity, REQUEST) } };
  return authenticateRequest(authentication, await verifyBadge(request, testAuthKeys), options);
}

const statusOf = async (...args: Parameters<typeof authenticate>): Promise<number> => {
  try {
    await authenticate(...args);
    return 200;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
};

const session = { userId: "user-1", sessionId: "session-1" };
const device = { userId: "user-1", credential: "device-key", permission: "transcription:work" } as const;

describe("a sessão do gateway", () => {
  test("aceita a sessão comum e expõe a pessoa, a sessão e a credencial", async () => {
    expect(await authenticate(session, "gateway-session")).toEqual({ userId: "user-1", sessionId: "session-1", credential: "session" });
  });

  test("nenhuma rota de sessão aceita a chave de dispositivo", async () => {
    expect(await statusOf(device, "gateway-session")).toBe(403);
  });

  test("uma credencial que a API não conhece nunca vira sessão comum", async () => {
    expect(await statusOf({ ...session, credential: "cookie" as never }, "gateway-session")).toBe(403);
  });
});

describe("a chave de dispositivo do serviço local", () => {
  test("aceita a chave com a permissão de transcrição e expõe o dono e a permissão", async () => {
    expect(await authenticate(device, "transcription-device-key")).toEqual({ userId: "user-1", credential: "device-key", permissions: ["transcription:work"] });
  });

  test("recusa uma sessão comum, mesmo vinda do auth", async () => {
    expect(await statusOf(session, "transcription-device-key")).toBe(403);
  });

  test("recusa uma permissão que não é a de transcrição", async () => {
    expect(await statusOf({ ...device, permission: "task:manage" }, "transcription-device-key")).toBe(403);
    expect(await statusOf({ ...device, permission: "deploy:report" }, "transcription-device-key")).toBe(403);
  });

  test("a chave do relato de deploy abre só o relato", async () => {
    expect(await statusOf({ ...device, permission: "deploy:report" }, "deploy-device-key")).toBe(200);
    expect(await statusOf(device, "deploy-device-key")).toBe(403);
  });

  test("a chave do programa dos modelos abre só as rotas dele", async () => {
    const program = { ...device, permission: "local-models:run" };
    expect(await statusOf(program, "local-models-device-key")).toBe(200);
    for (const other of ["transcription-device-key", "deploy-device-key", "gateway-session"] as const) expect(await statusOf(program, other), other).toBe(403);
    for (const claims of [device, session, { ...device, permission: "deploy:report" }]) expect(await statusOf(claims, "local-models-device-key")).toBe(403);
  });
});

// O papel (#488) so vem do auth, no cracha, e so numa sessao: o resto nunca administra.
describe("o papel de administrador", () => {
  const admin = { ...session, admin: true };

  test("a sessão que o auth marca é administradora", async () => {
    expect(await authenticate(admin, "gateway-session")).toMatchObject({ userId: "user-1", admin: true });
  });

  test("a sessão sem a marca é comum", async () => {
    expect(await authenticate(session, "gateway-session")).not.toHaveProperty("admin");
  });

  test("chave de acesso, link da agenda, token por execução e chave de dispositivo nunca administram", async () => {
    const options = { accessKey: true, sharedRead: true };
    for (const credential of ["access-key", "share-link", "run-token"] as const) {
      expect(await authenticate({ ...admin, credential }, "gateway-session", options), credential).not.toHaveProperty("admin");
    }
    expect(await authenticate({ ...device, admin: true }, "transcription-device-key")).not.toHaveProperty("admin");
  });
});

describe("a execução do token por execução", () => {
  test("vem so do cracha, e rotula o que o agente escreve", async () => {
    expect(await authenticate({ userId: "user-1", credential: "run-token", runId: "run-1" }, "gateway-session", { accessKey: true })).toMatchObject({ credential: "run-token", runId: "run-1" });
  });

  test("a chave de acesso e o token por execução só entram na rota que os aceita", async () => {
    expect(await statusOf({ userId: "user-1", credential: "access-key" }, "gateway-session")).toBe(403);
    expect(await statusOf({ userId: "user-1", credential: "run-token", runId: "run-1" }, "gateway-session")).toBe(403);
  });
});

describe("o link da agenda", () => {
  test("so lê, e a pessoa e o dono do link", async () => {
    expect(await authenticate({ userId: "dona", credential: "share-link" }, "gateway-session", { sharedRead: true })).toMatchObject({ userId: "dona", shared: true });
    expect(await statusOf({ userId: "dona", credential: "share-link" }, "gateway-session")).toBe(403);
  });
});

describe("o cracha que o auth assina para o pedido", () => {
  const verify = (headers: Record<string, string>, request: { method: string; url: string } = REQUEST) => verifyBadge({ ...request, headers }, testAuthKeys);
  const refused = async (headers: Record<string, string>, request?: { method: string; url: string }) => {
    await expect(verify(headers, request)).rejects.toMatchObject({ status: 401 });
  };
  const now = Math.floor(Date.now() / 1000);

  test("o pedido com o cracha valido da pessoa A vale como A, e o cabeçalho de identidade solto de B não conta", async () => {
    const claims = await verify({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST), "x-auth-user-id": "bia", "x-auth-credential": "session", "x-auth-admin": "true", "x-braid-run-id": "run-forjada" });

    expect(claims).toMatchObject({ userId: "ana", admin: false, runId: undefined });
  });

  test("sem cracha é 401, com cabeçalho de identidade ou sem ele", async () => {
    await refused({});
    await refused({ "x-auth-user-id": "ana", "x-auth-session-id": "s", "x-auth-credential": "session" });
    await refused({ "x-auth-gateway-key": "x".repeat(64), "x-auth-user-id": "ana" });
    await refused({ "x-auth-badge": "" });
  });

  test("cracha forjado (assinado por outra chave, com a chave desconhecida ou com o conteudo trocado) é 401", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const other = generateKeyPairSync("ed25519");
    await refused({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { privateKey: other.privateKey }) });
    await refused({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { kid: "chave-que-ninguem-publicou" }) });
    const [header, payload, signature] = badgeFor({ userId: "ana" }, REQUEST).split(".");
    const forged = JSON.parse(Buffer.from(payload as string, "base64url").toString());
    await refused({ "x-auth-badge": `${header}.${Buffer.from(JSON.stringify({ ...forged, sub: "bia", adm: true })).toString("base64url")}.${signature}` });
  });

  test("cracha vencido é 401, com a folga de relógio so para o que ainda não venceu", async () => {
    await refused({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { issuedAt: now - 120 }) });
    await refused({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { ttl: 3600 }) });
    expect(await verify({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { issuedAt: now - 20 }) })).toMatchObject({ userId: "ana" });
  });

  test("cracha de outra audiência (o do MCP) não abre a API", async () => {
    await refused({ "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST, { audience: "mcp" }) });
  });

  test("cracha de outro metodo ou de outro caminho não vale: o que o auth assinou para um pedido não serve a outro", async () => {
    const badge = badgeFor({ userId: "ana" }, { method: "GET", url: "/api/tasks" });
    await refused({ "x-auth-badge": badge }, { method: "DELETE", url: "/api/tasks" });
    await refused({ "x-auth-badge": badge }, { method: "GET", url: "/api/artifacts" });
    await refused({ "x-auth-badge": badge }, { method: "GET", url: "/api/tasks?from=2026-01-01" });
    await refused({ "x-auth-badge": badge }, { method: "GET", url: "/api/tasks/" });
  });

  test("outro tipo de token assinado pelo auth (a sessão, o token por execução) não é cracha", async () => {
    const { generateKeyPairSync, sign } = await import("node:crypto");
    const pair = generateKeyPairSync("ed25519");
    const keys = { publicKeyFor: async () => pair.publicKey.export({ format: "jwk" }) };
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const typed = (typ: string) => {
      const input = `${part({ alg: "EdDSA", typ, kid: "k" })}.${part({ sub: "ana", run: "run-1", role: "coder", prj: null, aud: "app-mcp", iat: now, exp: now + 30, jti: "j" })}`;
      return `${input}.${sign(null, Buffer.from(input), pair.privateKey).toString("base64url")}`;
    };
    for (const typ of ["run+jwt", "at+jwt", "screen+jwt", "box-request+jwt"]) {
      await expect(verifyBadge({ ...REQUEST, headers: { "x-auth-badge": typed(typ) } }, keys), typ).rejects.toMatchObject({ status: 401 });
    }
  });

  test("com o JWKS do auth fora do ar, nada passa: falha fechada", async () => {
    const down = { publicKeyFor: async () => { throw new Error("o auth nao responde"); } };
    await expect(verifyBadge({ ...REQUEST, headers: { "x-auth-badge": badgeFor({ userId: "ana" }, REQUEST) } }, down)).rejects.toMatchObject({ status: 401 });
    // E o conferidor da runtime tambem nao deixa passar quando a porta de chaves lanca.
    await expect(verifyAuthBadge(badgeFor({ userId: "ana" }, REQUEST), { keys: down, audience: "api", method: REQUEST.method, path: REQUEST.url })).resolves.toBeUndefined();
  });
});
