import { createServer, request as httpRequest, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ACCESS_KEY_ROUTES, MCP_BODY_LIMIT_BYTES } from "@repo/contracts/access-key";
import { CHAT_TEXT_MAX_LENGTH, MACHINE_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts";
import {
  DEPLOY_REPORT_PERMISSION,
  DEPLOY_LOG_BODY_LIMIT_BYTES,
  DEPLOY_LOG_CHUNK_MAX_BYTES,
  DEPLOY_REPORT_BODY_LIMIT_BYTES,
  LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES,
  TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES,
  TRANSCRIPTION_WORK_PERMISSION,
} from "@repo/contracts/device-key";
import type { AccessRequest } from "../auth-core/security/authorization.service";
import { signJwt, type AccessTokenClaims } from "../auth-core/security/jwt";
import { AccessDeniedError, AuthenticationFailedError } from "../common/errors";
import { RecordingAuthLogger } from "../common/logger";
import { SECURITY_POLICY } from "../config/security-policy";
import { AUTH_SCHEMA_VERSION } from "../db/readiness";
import type { DeviceKeyIdentity } from "../domain/device-keys/device-key";
import { generateSigningKey, privateKeyFromPem } from "../domain/crypto/signing-key";
import { forwardedBadge, testBadgeSigner } from "../testing/badges";
import { startFakeHttpServer, type FakeHttpServer } from "../testing/fake-http-server";
import { createAuthHttpServer, type AuthHttpServer, type AuthHttpServerDependencies } from "./auth-server";

const ISSUER = "https://auth.example.test";
const AUDIENCE = "timeline-api";

const key = generateSigningKey();
const privateKey = privateKeyFromPem(key.privateKeyPem);

function accessToken(overrides: Partial<AccessTokenClaims> = {}): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  return signJwt(
    {
      iss: ISSUER,
      aud: AUDIENCE,
      sub: "user-1",
      sid: "session-1",
      jti: "token-1",
      iat: issuedAt,
      exp: issuedAt + 900,
      perms: ["task:read", "task:create"],
      denies: [],
      roles: ["member"],
      amr: ["pwd"],
      auth_time: issuedAt,
      ...overrides,
    },
    { kid: key.kid, privateKey },
  );
}

/** As chaves publicas do auth de mentira, como a API e o MCP as leem do JWKS. */
const keys = { publicKeyFor: async (kid: string) => (kid === key.kid ? key.publicJwk : null) };
const badgeKey = { kid: key.kid, privateKey };

const owner: DeviceKeyIdentity = {
  keyId: "device-key-1",
  userId: "owner-1",
  permission: TRANSCRIPTION_WORK_PERMISSION,
};

function fakeDatabase(): AuthHttpServerDependencies["database"] {
  return {
    async query(sql: string) {
      if (sql.includes("auth_schema_meta")) return { rows: [{ version: AUTH_SCHEMA_VERSION }] } as never;
      return { rows: [{ ok: 1 }], rowCount: 1 } as never;
    },
  } as AuthHttpServerDependencies["database"];
}

interface ProxyServer {
  readonly server: AuthHttpServer;
  readonly base: string;
  readonly authorized: AccessRequest[];
}

/** As famílias fora do proxy existem para o tipo; o proxy não as aciona. */
function serverDependencies(overrides: Partial<AuthHttpServerDependencies> = {}): AuthHttpServerDependencies {
  return {
    database: fakeDatabase(),
    signingKeyService: {
      publicJwks: () => ({ keys: [key.publicJwk] }),
      publicKeyFor: async (kid: string) => (kid === key.kid ? key.publicJwk : null),
    },
    env: { issuer: ISSUER, audience: AUDIENCE },
    authorizationService: { currentUser: async () => { throw new Error("unexpected currentUser"); } },
    loginWithPassword: { execute: async () => { throw new Error("unexpected login"); } },
    refresh: { execute: async () => { throw new Error("unexpected refresh"); } },
    logout: { execute: async () => { throw new Error("unexpected logout"); } },
    logoutAll: { execute: async () => { throw new Error("unexpected logoutAll"); } },
    currentUser: { execute: async () => { throw new Error("unexpected currentUser usecase"); } },
    inspectInvite: { execute: async () => { throw new Error("unexpected inspectInvite"); } },
    acceptInvite: { execute: async () => { throw new Error("unexpected acceptInvite"); } },
    createInvite: { execute: async () => { throw new Error("unexpected createInvite"); } },
    ...overrides,
  } as AuthHttpServerDependencies;
}

async function startProxyServer(input: {
  apiServiceUrl: string;
  authorize?: (request: AccessRequest) => Promise<void>;
  deviceKey?: DeviceKeyIdentity | null;
  /** O segredo de link que vale, e o dono dele. */
  shareToken?: string;
  authorizeShared?: () => Promise<void>;
  /** A chave de acesso que vale, de `user-1`. */
  accessKey?: string;
  mcpServiceUrl?: string;
}): Promise<ProxyServer> {
  const authorized: AccessRequest[] = [];
  const server = createAuthHttpServer({
    dependencies: serverDependencies({
      proxy: {
        env: {
          apiServiceUrl: input.apiServiceUrl,
          mcpServiceUrl: input.mcpServiceUrl ?? "http://127.0.0.1:9",
          issuer: ISSUER,
          audience: AUDIENCE,
        },
        authorization: {
          async execute(request) {
            authorized.push(request);
            await input.authorize?.(request);
            return { userId: request.userId, sessionId: request.sessionId, email: "", name: "", admin: false };
          },
          async executeSharedRead() {
            await input.authorizeShared?.();
          },
          async executeAccessKey() {},
          async requireActiveUser() {},
        },
        badges: testBadgeSigner(badgeKey),
        runRevocations: {
          async revoke() {},
          async revokes() {
            return false;
          },
        },
        logger: new RecordingAuthLogger(),
        async screenCredential() {
          return "credencial-da-tela";
        },
        accessKeys: {
          async execute(value) {
            if (value !== input.accessKey) throw new AuthenticationFailedError("access key not valid");
            return { keyId: "access-key-1", userId: "user-1" };
          },
        },
        shareLinks: {
          async execute(token) {
            if (token !== input.shareToken) throw new AuthenticationFailedError("share link not valid");
            return { userId: "owner-1", name: "Dona" };
          },
        },
        signingKeyService: {
          publicKeyFor: async (kid: string) => (kid === key.kid ? key.publicJwk : null),
        },
        deviceKeyAuthenticator: {
          async execute(value) {
            return input.deviceKey && value === "bdk_valid" ? input.deviceKey : null;
          },
        },
      },
    }),
    logger: new RecordingAuthLogger(),
  });
  const base = await server.listen(0, "127.0.0.1");
  return { server, base, authorized };
}

function bodyOf(field: string, bytes: number): string {
  const overhead = Buffer.byteLength(JSON.stringify({ [field]: "" }));
  return JSON.stringify({ [field]: "a".repeat(bytes - overhead) });
}

describe("proxy Fastify: chave de dispositivo, bearer e limites", () => {
  let upstream: FakeHttpServer | undefined;
  let proxy: ProxyServer | undefined;

  afterEach(async () => {
    await proxy?.server.close();
    proxy = undefined;
    await upstream?.close();
    upstream = undefined;
  });

  it("serve a chave de dispositivo antes do proxy geral e encaminha só a identidade validada", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url, deviceKey: owner });

    const response = await fetch(`${proxy.base}/api/transcription-worker/next`, {
      method: "POST",
      headers: {
        authorization: "Bearer bdk_valid",
        "content-type": "application/json",
        "x-auth-user-id": "intruder",
        "x-auth-session-id": "forged",
        "x-auth-permissions": "other",
        "x-auth-admin": "true",
      },
      body: "{}",
    });

    expect(response.status).toBe(200);
    expect(proxy.authorized).toEqual([]);
    expect(upstream.requests).toHaveLength(1);
    const forwarded = upstream.requests[0];
    expect(forwarded).toMatchObject({ method: "POST", path: "/api/transcription-worker/next", body: "{}" });
    expect(await forwardedBadge(forwarded, keys)).toEqual({
      userId: "owner-1",
      credential: "device-key",
      permission: TRANSCRIPTION_WORK_PERMISSION,
      admin: false,
      sessionId: undefined,
      runId: undefined,
    });
    for (const name of ["x-auth-gateway-key", "x-auth-user-id", "x-auth-permissions", "x-auth-device-key-id", "x-auth-admin", "x-auth-session-id"]) {
      expect(forwarded?.headers[name], name).toBeUndefined();
    }
    expect(forwarded?.headers.authorization).toBeUndefined();
  });

  // Transcritor e pipeline têm cada um a própria chave (#459): revogar ou vazar uma não abre as rotas do outro.
  it.each<{ permission: DeviceKeyIdentity["permission"]; own: string[]; other: string[][] }>([
    {
      permission: TRANSCRIPTION_WORK_PERMISSION,
      own: ["POST", "/api/transcription-worker/next"],
      other: [["PUT", "/api/deploy-report/runs/run-1"], ["PUT", "/api/deploy-report/runs/run-1/steps/deploy/log"]],
    },
    {
      permission: DEPLOY_REPORT_PERMISSION,
      own: ["PUT", "/api/deploy-report/runs/run-1"],
      other: [["POST", "/api/transcription-worker/next"], ["POST", "/api/transcription-worker/deliver"]],
    },
  ])("aceita a chave $permission só nas rotas do serviço dela", async ({ permission, own, other }) => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url, deviceKey: { ...owner, permission } });
    const call = ([method, path]: string[]) =>
      fetch(`${proxy?.base}${path}`, {
        method,
        headers: { authorization: "Bearer bdk_valid", "content-type": "application/json" },
        body: "{}",
      });

    for (const route of other) expect((await call(route)).status).toBe(403);
    expect(upstream.requests).toEqual([]);

    expect((await call(own)).status).toBe(200);
    expect(upstream.requests).toHaveLength(1);
  });

  it("recusa sessão comum na porta da chave e a chave na porta da sessão", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url, deviceKey: owner });

    const sessionOnDevice = await fetch(`${proxy.base}/api/transcription-worker/next`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken()}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(sessionOnDevice.status).toBe(401);
    expect(await sessionOnDevice.text()).toBe("");

    const deviceOnGeneral = await fetch(`${proxy.base}/api/tasks`, {
      method: "POST",
      headers: { authorization: "Bearer bdk_valid", "content-type": "application/json" },
      body: "{}",
    });
    expect(deviceOnGeneral.status).toBe(401);
    expect(await deviceOnGeneral.text()).toBe("");

    expect(upstream.requests).toEqual([]);
    expect(proxy.authorized).toEqual([]);
  });

  it("autoriza antes de encaminhar, remove identidades forjadas e preserva status, headers, corpo e query", async () => {
    upstream = await startFakeHttpServer(() => ({
      status: 201,
      body: "created",
      headers: { "content-type": "application/problem+json", "x-upstream": "yes" },
    }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await fetch(`${proxy.base}/api/artifacts?taskId=t1&tagId=g1`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken()}`,
        "content-type": "application/json",
        "x-auth-user-id": "intruder",
        "x-auth-session-id": "forged",
        "x-auth-permissions": "*:manage",
        "x-auth-gateway-key": "forged-key",
        "x-auth-admin": "true",
        "x-custom": "preserved",
      },
      body: JSON.stringify({ title: "Nota" }),
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("x-upstream")).toBe("yes");
    expect(await response.text()).toBe("created");
    expect(proxy.authorized).toEqual([
      { userId: "user-1", sessionId: "session-1", resource: "artifact", action: "create", targetUserId: undefined },
    ]);

    expect(upstream.requests).toHaveLength(1);
    const forwarded = upstream.requests[0];
    expect(forwarded).toMatchObject({
      method: "POST",
      path: "/api/artifacts?taskId=t1&tagId=g1",
      body: JSON.stringify({ title: "Nota" }),
    });
    // O cracha cobre o metodo e o caminho com a query, e diz a identidade do bearer: nada do que o cliente escreveu.
    expect(await forwardedBadge(forwarded, keys)).toEqual({ userId: "user-1", credential: "session", sessionId: "session-1", admin: false, permission: undefined, runId: undefined });
    for (const name of ["x-auth-gateway-key", "x-auth-user-id", "x-auth-session-id", "x-auth-permissions", "x-auth-admin"]) {
      expect(forwarded?.headers[name], name).toBeUndefined();
    }
    expect(forwarded?.headers["x-custom"]).toBe("preserved");
    expect(forwarded?.headers.authorization).toBeUndefined();
  });

  it("nega com 403 vazio antes de tocar o upstream e lê o usuário alvo do corpo do agente", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({
      apiServiceUrl: upstream.url,
      authorize: async () => {
        throw new AccessDeniedError("denied");
      },
    });

    const denied = await fetch(`${proxy.base}/api/requests`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken()}`, "content-type": "application/json" },
      body: JSON.stringify({ userId: "user-2", text: "oi" }),
    });

    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe("");
    expect(upstream.requests).toEqual([]);
    expect(proxy.authorized).toEqual([
      { userId: "user-1", sessionId: "session-1", resource: "agent", action: "execute", targetUserId: "user-2" },
    ]);
  });

  it("responde 500 sem policy para caminho fora do contrato, sem tocar o upstream", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await fetch(`${proxy.base}/api/desconhecido`, {
      headers: { authorization: `Bearer ${accessToken()}`, "x-correlation-id": "proxy-policy" },
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("x-correlation-id")).toBe("proxy-policy");
    expect(await response.json()).toEqual({ code: "internal_error", correlationId: "proxy-policy" });
    expect(upstream.requests).toEqual([]);
  });

  it("trata indisponibilidade do upstream como 500, nunca como falha de autenticação", async () => {
    const deadUpstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    const deadUrl = deadUpstream.url;
    await deadUpstream.close();
    proxy = await startProxyServer({ apiServiceUrl: deadUrl });

    const response = await fetch(`${proxy.base}/api/tasks`, {
      headers: { authorization: `Bearer ${accessToken()}`, "x-correlation-id": "upstream-down" },
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("x-correlation-id")).toBe("upstream-down");
    expect(await response.json()).toEqual({ code: "internal_error", correlationId: "upstream-down" });
  });

  it("recusa JSON malformado com 400 invalid_request de quem se identificou, e com 401 de quem não", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });
    const send = (headers: Record<string, string>) =>
      fetch(`${proxy?.base}/api/tasks`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{oops" });

    const identified = await send({ authorization: `Bearer ${accessToken()}` });
    expect(identified.status).toBe(400);
    expect(await identified.json()).toEqual({ code: "invalid_request" });
    expect((await send({})).status).toBe(401);
    expect(upstream.requests).toEqual([]);
  });

  describe("o modelo declarado pelo cliente", () => {
    const declared = { "x-braid-model": "claude-opus-5-5", "x-braid-model-provider": "anthropic" };
    const forwardedModel = () => [upstream?.requests[0]?.headers["x-braid-model"], upstream?.requests[0]?.headers["x-braid-model-provider"]];

    it.each([
      ["da sessao de uma pessoa", "POST", "/api/artifacts", () => ({ authorization: `Bearer ${accessToken()}`, "content-type": "application/json" })],
      ["do visitante com o link", "GET", "/api/tasks/t1", () => ({ "x-share-token": "segredo" })],
      ["da chave de dispositivo", "POST", "/api/transcription-worker/next", () => ({ authorization: "Bearer bdk_valid", "content-type": "application/json" })],
    ])("e ignorado no pedido %s", async (_, method, path, credential) => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo", deviceKey: owner });

      const response = await fetch(`${proxy.base}${path}`, {
        method,
        headers: { ...credential(), ...declared },
        ...(method === "GET" ? {} : { body: "{}" }),
      });

      expect(response.status).toBe(200);
      expect(forwardedModel()).toEqual([undefined, undefined]);
    });

    it("vale com a chave de acesso: e o agente dizendo quem e", async () => {
      const accessKey = `bak_${"m".repeat(43)}`;
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, accessKey });

      await fetch(`${proxy.base}/api/artifacts`, {
        method: "POST",
        headers: { authorization: `Bearer ${accessKey}`, "content-type": "application/json", ...declared },
        body: "{}",
      });

      expect(forwardedModel()).toEqual(["claude-opus-5-5", "anthropic"]);
    });
  });

  it("repassa a leitura condicional de um artefato com o cracha assinado e devolve o 304 sem corpo (ADR 0074)", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 304, body: "", headers: { etag: '"tela"', "cache-control": "private, no-store" } }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await fetch(`${proxy.base}/api/artifacts/a1`, {
      headers: { authorization: `Bearer ${accessToken()}`, "if-none-match": '"tela"' },
    });

    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
    expect(response.headers.get("etag")).toBe('"tela"');
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(upstream.requests[0]?.headers["if-none-match"]).toBe('"tela"');
    expect(await forwardedBadge(upstream.requests[0], keys)).toMatchObject({ userId: "user-1", credential: "session" });
  });

  describe("visitante com o link da agenda", () => {
    const visit = (base: string, path: string, init: RequestInit = {}) =>
      fetch(`${base}${path}`, { ...init, headers: { "x-share-token": "segredo", ...(init.headers as Record<string, string>) } });

    it("encaminha a leitura como o dono, marcada como visitante e sem o segredo", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo" });

      const response = await visit(proxy.base, "/api/tasks/t1", {
        headers: { "x-auth-user-id": "intruder", "x-auth-session-id": "forged", "x-auth-admin": "true" },
      });

      expect(response.status).toBe(200);
      expect(proxy.authorized).toEqual([]);
      const forwarded = upstream.requests[0];
      expect(await forwardedBadge(forwarded, keys)).toMatchObject({ userId: "owner-1", credential: "share-link", sessionId: undefined, admin: false });
      expect(forwarded?.headers["x-share-token"]).toBeUndefined();
      for (const name of ["x-auth-user-id", "x-auth-access", "x-auth-session-id", "x-auth-admin"]) expect(forwarded?.headers[name], name).toBeUndefined();
    });

    it("deixa o visitante ler o catálogo da marca do projeto, com a leitura condicional de ponta a ponta", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 304, body: "", headers: { etag: '"versao"' } }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo" });

      const response = await visit(proxy.base, "/api/projects/mark-catalog", { headers: { "if-none-match": '"versao"' } });

      expect(response.status).toBe(304);
      expect(response.headers.get("etag")).toBe('"versao"');
      expect(upstream.requests[0]?.headers["if-none-match"]).toBe('"versao"');
      expect(await forwardedBadge(upstream.requests[0], keys)).toMatchObject({ credential: "share-link" });
    });

    it.each([
      ["POST", "/api/tasks"],
      ["PATCH", "/api/tasks/t1"],
      ["PUT", "/api/tasks/t1/situation"],
      ["DELETE", "/api/artifacts/a1"],
      ["POST", "/api/tasks/daily-reading"],
      ["HEAD", "/api/tasks"],
      ["GET", "/api/requests"],
      ["GET", "/api/requests/r1"],
      ["GET", "/api/ai/config"],
      ["GET", "/api/places"],
      ["GET", "/api/projects"],
      ["GET", "/api/projects/p1"],
      ["PATCH", "/api/projects/p1"],
      ["POST", "/api/projects/mark-catalog"],
      ["PATCH", "/api/projects/mark-catalog"],
      ["GET", "/api/recurrences"],
      ["GET", "/api/tags"],
      ["GET", "/api/tasks/t1/situation"],
      // O `fetch` ja resolve o `..` antes de enviar: aqui chega o caminho sem ele, que cai numa rota fechada. O caminho cru com
      // `..` ou separador escrito como escape e 400, provado com o pedido sem normalizar mais abaixo.
      ["GET", "/api/tasks/%2e%2e/requests"],
    ])("recusa %s %s com 403, sem tocar a API", async (method, path) => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo" });

      const response = await visit(proxy.base, path, { method });

      expect(response.status).toBe(403);
      expect(upstream.requests).toEqual([]);
    });

    it("segue as permissões de leitura do dono do link", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({
        apiServiceUrl: upstream.url,
        shareToken: "segredo",
        authorizeShared: async () => { throw new AccessDeniedError("denied"); },
      });

      expect((await visit(proxy.base, "/api/tasks")).status).toBe(403);
      expect(upstream.requests).toEqual([]);
    });

    it("recusa com 401 um link desconhecido e quem não traz nada", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url });

      expect((await visit(proxy.base, "/api/tasks")).status).toBe(401);
      expect((await fetch(`${proxy.base}/api/tasks`)).status).toBe(401);
      expect(upstream.requests).toEqual([]);
    });

    it("um bearer vencido continua 401, mesmo com um link válido junto", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo" });

      const response = await visit(proxy.base, "/api/tasks", {
        headers: { authorization: `Bearer ${accessToken({ exp: Math.floor(Date.now() / 1000) - 60 })}` },
      });

      expect(response.status).toBe(401);
      expect(upstream.requests).toEqual([]);
    });
  });

  describe("o MCP do app no endereço público", () => {
    const key = `bak_${"a".repeat(43)}`;
    const message = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

    it("entrega ao MCP o caminho, o corpo e a chave, sem identidade, execução nem a chave interna", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "{}", headers: { "content-type": "application/json" } }));
      proxy = await startProxyServer({ apiServiceUrl: "http://127.0.0.1:9", mcpServiceUrl: upstream.url, accessKey: key });

      const response = await fetch(`${proxy.base}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
          "x-braid-model": "claude-opus-5-5",
          "x-auth-user-id": "intruder",
          "x-auth-gateway-key": "forged",
          "x-braid-run-id": "forged-run",
          "x-braid-via": "forged",
          "x-braid-share-token": "forged",
          cookie: "a=b",
        },
        body: message,
      });

      expect(response.status).toBe(200);
      const [forwarded] = upstream.requests;
      expect(forwarded).toMatchObject({ method: "POST", path: "/mcp", body: message });
      expect(forwarded?.headers).toMatchObject({
        authorization: `Bearer ${key}`,
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
        "x-braid-model": "claude-opus-5-5",
      });
      // O que o MCP recebe do auth e o cracha dele (audiencia `mcp`, POST /mcp, a dona da chave), nunca o que o cliente escreveu.
      expect(await forwardedBadge(forwarded, keys, "mcp")).toMatchObject({ userId: "user-1", credential: "access-key" });
      expect(await forwardedBadge(forwarded, keys, "api")).toBeUndefined();
      for (const name of ["x-auth-user-id", "x-auth-gateway-key", "x-braid-run-id", "x-braid-via", "x-braid-share-token", "cookie"]) {
        expect(forwarded?.headers[name], name).toBeUndefined();
      }
    });

    it("só a chave de acesso entra: sessão, chave de dispositivo, link da agenda e nada são 401 sem tocar o MCP", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "{}" }));
      proxy = await startProxyServer({
        apiServiceUrl: "http://127.0.0.1:9",
        mcpServiceUrl: upstream.url,
        accessKey: key,
        deviceKey: owner,
        shareToken: "link-da-agenda",
      });
      const post = (headers: Record<string, string>) =>
        fetch(`${proxy?.base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: message });

      for (const headers of [
        {},
        { authorization: `Bearer ${accessToken()}` },
        { authorization: "Bearer bdk_valid" },
        { "x-braid-share-token": "link-da-agenda" },
        { authorization: `Bearer bak_${"b".repeat(43)}` },
      ] as Record<string, string>[]) {
        const response = await post(headers);
        expect(response.status, JSON.stringify(headers)).toBe(401);
        expect(await response.text()).toBe("");
      }
      expect(upstream.requests).toEqual([]);
    });

    it("não diz à API a execução que o cliente diz ter, também com sessão: a execução so vem do token, dentro do cracha", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 201, body: "{}" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url });

      await fetch(`${proxy.base}/api/tasks`, {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken()}`, "content-type": "application/json", "x-braid-run-id": "forged-run" },
        body: "{}",
      });

      expect(await forwardedBadge(upstream.requests[0], keys)).toMatchObject({ credential: "session", runId: undefined });
    });

    it("descarta o cracha que o cliente manda: o que chega a API e sempre o que o auth assinou para aquele pedido", async () => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "{}" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url });
      const forged = await testBadgeSigner(badgeKey).sign(
        { audience: "api", method: "GET", path: "/api/tasks" },
        { userId: "intruder", credential: "session", admin: true },
      );

      await fetch(`${proxy.base}/api/tasks`, { headers: { authorization: `Bearer ${accessToken()}`, "x-auth-badge": forged } });

      const claims = await forwardedBadge(upstream.requests[0], keys);
      expect(upstream.requests[0]?.headers["x-auth-badge"]).not.toBe(forged);
      expect(claims).toMatchObject({ userId: "user-1", admin: false });
    });
  });

  // O corpo so e lido depois de quem chama ser conferido, entao o teto aparece para quem tem credencial: no limite o pedido
  // chega ao destino (200), um byte acima e 413.
  describe("limites de corpo", () => {
    const writes = ACCESS_KEY_ROUTES.filter((route) => route.method !== "GET").map((route) => [route.method, route.path.replace(/:\w+/g, "id-1")] as const);
    const accessKey = `bak_${"m".repeat(43)}`;
    const deploy: DeviceKeyIdentity = { ...owner, permission: DEPLOY_REPORT_PERMISSION };

    async function startWith(deviceKey: DeviceKeyIdentity = owner): Promise<string> {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, mcpServiceUrl: upstream.url, accessKey, deviceKey });
      return proxy.base;
    }

    const sender = (base: string, path: string, method: string, token: string) => (body: string) =>
      fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": "k" }, body });

    it.each([["POST", "/mcp"] as const, ...writes])("%s %s aceita o que o MCP aceita e recusa um byte acima", async (method, path) => {
      const send = sender(await startWith(), path, method, accessKey);

      expect((await send(bodyOf("text", MCP_BODY_LIMIT_BYTES))).status).toBe(200);
      expect((await send(bodyOf("text", MCP_BODY_LIMIT_BYTES + 1))).status).toBe(413);
    });

    it("aceita na Leitura diária até o teto e recusa um byte acima", async () => {
      const send = sender(await startWith(), "/api/tasks/daily-reading", "POST", accessToken());

      expect((await send(bodyOf("markdown", SECURITY_POLICY.maxLargeRequestBodyBytes))).status).toBe(200);
      const aboveLimit = await send(bodyOf("markdown", SECURITY_POLICY.maxLargeRequestBodyBytes + 1));
      expect(aboveLimit.status).toBe(413);
      expect(await aboveLimit.json()).toEqual({ code: "payload_too_large" });
    });

    it("mantém o limite comum nas demais rotas do proxy", async () => {
      const base = await startWith();

      const common = await sender(base, "/api/requests", "POST", accessToken())(bodyOf("title", 200 * 1024));
      expect(common.status).toBe(413);
      expect(await common.json()).toEqual({ code: "payload_too_large" });

      expect((await sender(base, "/api/transcription-worker/next", "POST", "bdk_valid")(bodyOf("title", 200 * 1024))).status).toBe(413);
    });

    it("aceita no relato de deploy até o teto próprio e recusa um byte acima", async () => {
      const send = sender(await startWith(deploy), "/api/deploy-report/runs/run-1", "PUT", "bdk_valid");

      expect((await send(bodyOf("message", DEPLOY_REPORT_BODY_LIMIT_BYTES))).status).toBe(200);
      expect((await send(bodyOf("message", DEPLOY_REPORT_BODY_LIMIT_BYTES + 1))).status).toBe(413);
    });

    it("aceita no pedaço de log do deploy o texto máximo de bytes ESC (seis vezes o texto em JSON) e recusa um byte acima do teto próprio", async () => {
      const send = sender(await startWith(deploy), "/api/deploy-report/runs/run-1/steps/unit/log", "PUT", "bdk_valid");

      const worstCase = JSON.stringify({ offset: 0, bytes: DEPLOY_LOG_CHUNK_MAX_BYTES, text: "\u001b".repeat(DEPLOY_LOG_CHUNK_MAX_BYTES) });
      expect(worstCase.length).toBeGreaterThan(SECURITY_POLICY.maxDeployReportBodyBytes);
      expect((await send(worstCase)).status).toBe(200);
      expect((await send(bodyOf("text", DEPLOY_LOG_BODY_LIMIT_BYTES))).status).toBe(200);
      expect((await send(bodyOf("text", DEPLOY_LOG_BODY_LIMIT_BYTES + 1))).status).toBe(413);
    });

    it("aceita no relato do chat local até o teto próprio e recusa um byte acima, sem alargar o resto de /api/requests", async () => {
      const base = await startWith();
      const token = accessToken();
      const send = sender(base, "/api/requests/local/claude-session-1", "PUT", token);

      expect((await send(bodyOf("message", LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES))).status).toBe(200);
      expect((await send(bodyOf("message", LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES + 1))).status).toBe(413);
      expect((await sender(base, "/api/requests", "POST", token)(bodyOf("text", SECURITY_POLICY.maxRequestBodyBytes + 1))).status).toBe(413);
    });

    it("aceita no relato do computador até o teto próprio e recusa um byte acima, sem alargar o resto de /api/ai/machines", async () => {
      const base = await startWith();
      const token = accessToken();
      const send = sender(base, "/api/ai/machines/mesa-linux", "PUT", token);

      expect((await send(bodyOf("name", MACHINE_REPORT_BODY_LIMIT_BYTES))).status).toBe(200);
      expect((await send(bodyOf("name", MACHINE_REPORT_BODY_LIMIT_BYTES + 1))).status).toBe(413);
      const requests = sender(base, "/api/ai/machines/mesa-linux/model-requests", "POST", token);
      expect((await requests(bodyOf("model", SECURITY_POLICY.maxRequestBodyBytes + 1))).status).toBe(413);
    });

    it("deixa passar um pedido do chat no limite de caracteres, todos acentuados", async () => {
      proxy = await startProxyServer({ apiServiceUrl: "http://127.0.0.1:9" });
      const body = JSON.stringify({ userId: "user-1", text: "ã".repeat(CHAT_TEXT_MAX_LENGTH) });

      const response = await fetch(`${proxy.base}/api/requests`, { method: "POST", headers: { "content-type": "application/json" }, body });

      // 401 e nao 413: o corpo coube no teto, e a recusa e a falta de sessao.
      expect(response.status).toBe(401);
    });

    it("aceita na entrega da transcrição até o teto e recusa um byte acima", async () => {
      const send = sender(await startWith(), "/api/transcription-worker/deliver", "POST", "bdk_valid");

      expect((await send(bodyOf("result", TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES))).status).toBe(200);
      const aboveLimit = await send(bodyOf("result", TRANSCRIPTION_DELIVERY_BODY_LIMIT_BYTES + 1));
      expect(aboveLimit.status).toBe(413);
      expect(await aboveLimit.json()).toEqual({ code: "payload_too_large" });
    });
  });

  it("mantém o correlation id também nas respostas do proxy", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 204, body: "" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await fetch(`${proxy.base}/api/tasks/t1`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${accessToken()}`, "x-correlation-id": "proxy-trace" },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("x-correlation-id")).toBe("proxy-trace");
  });
});

describe("proxy Fastify: stream (SSE) da API", () => {
  let proxy: ProxyServer | undefined;
  let sse: Server | undefined;
  let open: ServerResponse[] = [];

  afterEach(async () => {
    await proxy?.server.close();
    proxy = undefined;
    for (const response of open) response.destroy();
    open = [];
    await new Promise<void>((resolve) => (sse ? sse.close(() => resolve()) : resolve()));
    sse = undefined;
  });

  /** Um upstream que abre um stream, manda o primeiro frame e segura o resto ate o teste liberar. */
  async function startSseUpstream(): Promise<{ url: string; release: () => void; closed: Promise<void> }> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let markClosed!: () => void;
    const closed = new Promise<void>((resolve) => (markClosed = resolve));
    sse = createServer((_request, response) => {
      open.push(response);
      response.on("close", markClosed);
      response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform" });
      response.write(": open\n\nid: 1\ndata: {\"n\":1}\n\n");
      void gate.then(() => response.end("id: 2\ndata: {\"n\":2}\n\n"));
    });
    await new Promise<void>((resolve) => sse!.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(sse.address() as AddressInfo).port}`, release, closed };
  }

  it("entrega o primeiro frame antes de o upstream terminar, sem guardar o corpo", async () => {
    const upstream = await startSseUpstream();
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await fetch(`${proxy.base}/api/agent-runs/run-1/stream`, {
      headers: { authorization: `Bearer ${accessToken()}`, "last-event-id": "0" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("id: 1")) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }

    expect(text).toContain('id: 1\ndata: {"n":1}');
    expect(text).not.toContain("id: 2");
    upstream.release();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(rest).toContain("id: 2");
  });

  it("o cliente que desconecta derruba a conexao com o upstream", async () => {
    const upstream = await startSseUpstream();
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });
    const controller = new AbortController();

    const response = await fetch(`${proxy.base}/api/agent-runs/run-1/stream`, {
      headers: { authorization: `Bearer ${accessToken()}` },
      signal: controller.signal,
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    controller.abort();

    await expect(Promise.race([upstream.closed, new Promise((_, reject) => setTimeout(() => reject(new Error("upstream seguiu aberto")), 2000))])).resolves.toBeUndefined();
  });

  it("pede a permissao de execucao do agente, e o gateway repassa a identidade e o Last-Event-ID", async () => {
    let seen: Record<string, string | string[] | undefined> = {};
    sse = createServer((request, response) => {
      seen = request.headers;
      response.writeHead(204).end();
    });
    await new Promise<void>((resolve) => sse!.listen(0, "127.0.0.1", resolve));
    proxy = await startProxyServer({ apiServiceUrl: `http://127.0.0.1:${(sse.address() as AddressInfo).port}` });

    const response = await fetch(`${proxy.base}/api/agent-runs/run-1/stream`, {
      headers: { authorization: `Bearer ${accessToken()}`, "last-event-id": "7", "x-auth-user-id": "intruder" },
    });

    expect(response.status).toBe(204);
    expect(proxy.authorized[0]).toMatchObject({ resource: "agent", action: "read" });
    expect(seen["last-event-id"]).toBe("7");
    // O stream e um GET como outro: o cracha cobre o metodo e o caminho do stream, e a conexao aberta nao depende dele depois.
    expect(await forwardedBadge({ method: "GET", path: "/api/agent-runs/run-1/stream", headers: seen }, keys)).toMatchObject({ userId: "user-1", credential: "session" });
    expect(seen["x-auth-user-id"]).toBeUndefined();
    expect(seen["x-auth-gateway-key"]).toBeUndefined();
  });

  it("desligar o gateway com um stream aberto termina logo, sem esperar o cliente", async () => {
    const upstream = await startSseUpstream();
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });
    const response = await fetch(`${proxy.base}/api/agent-runs/run-1/stream`, { headers: { authorization: `Bearer ${accessToken()}` } });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();

    const started = Date.now();
    await proxy.server.close();
    proxy = undefined;

    expect(Date.now() - started).toBeLessThan(2000);
    await reader.cancel().catch(() => undefined);
  });
});

/**
 * Um pedido com o caminho exatamente como veio: o `fetch` (WHATWG URL) resolve `..` e `%2e%2e` antes de enviar, e por isso nao
 * serve para provar o que o servidor faz com eles.
 */
function rawRequest(base: string, path: string, headers: Record<string, string> = {}, method = "GET"): Promise<{ status: number; body: string }> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname, port, path, method, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString() }));
    });
    request.on("error", reject);
    request.end(method === "GET" ? undefined : "{}");
  });
}

describe("proxy Fastify: um caminho so para a politica e para o encaminhamento", () => {
  let upstream: FakeHttpServer | undefined;
  let proxy: ProxyServer | undefined;
  const session = () => ({ authorization: `Bearer ${accessToken({ roles: ["member"] })}` });
  const accessKey = `bak_${"c".repeat(43)}`;

  afterEach(async () => {
    await proxy?.server.close();
    proxy = undefined;
    await upstream?.close();
    upstream = undefined;
  });

  const UNSAFE = [
    "/api/ai/%2e%2e/tasks",
    "/api/ai/%2E%2E/tasks",
    "/api/ai/../tasks",
    "/api/ai/./tasks",
    "/api/ai/.%2e/tasks",
    "/api/tasks/..%2ftasks",
    "/api/tasks/a%2fb",
    "/api/tasks/a%5cb",
    "/api/tasks/a\\b",
    "/api/tasks/..%5crequests",
  ];

  it.each(UNSAFE)("a sessao com %s recebe 400, sem politica nem encaminhamento", async (path) => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await rawRequest(proxy.base, path, session());

    expect(response.status).toBe(400);
    expect(proxy.authorized).toEqual([]);
    expect(upstream.requests).toEqual([]);
  });

  it.each(UNSAFE)("a chave de acesso com %s recebe 400 sem tocar a API", async (path) => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url, accessKey });

    const response = await rawRequest(proxy.base, path, { authorization: `Bearer ${accessKey}` });

    expect(response.status).toBe(400);
    expect(upstream.requests).toEqual([]);
  });

  it.each(UNSAFE.map((path) => path.replace("/api/ai/", "/api/transcription-worker/").replace("/api/tasks/", "/api/transcription-worker/")))(
    "a chave de dispositivo com %s recebe 400 sem tocar a API",
    async (path) => {
      upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
      proxy = await startProxyServer({ apiServiceUrl: upstream.url, deviceKey: owner });

      const response = await rawRequest(proxy.base, path, { authorization: "Bearer bdk_valid" });

      expect(response.status).toBe(400);
      expect(upstream.requests).toEqual([]);
    },
  );

  it("responde o 400 do servico, sem detalhe do caminho", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await rawRequest(proxy.base, "/api/ai/%2e%2e/tasks", session());

    expect(response.status).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ code: "invalid_request" });
  });

  it("o stream e o link da agenda seguem a mesma regra", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url, shareToken: "segredo" });

    const stream = await rawRequest(proxy.base, "/api/agent-runs/%2e%2e/tasks/stream", session());
    const shared = await rawRequest(proxy.base, "/api/tasks/%2e%2e/tasks", { "x-share-token": "segredo" });

    expect([stream.status, shared.status]).toEqual([400, 400]);
    expect(upstream.requests).toEqual([]);
  });

  it("o /mcp nao encaminha caminho do cliente: so o /mcp exato chega ao MCP", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "{}" }));
    proxy = await startProxyServer({ apiServiceUrl: "http://127.0.0.1:9", mcpServiceUrl: upstream.url, accessKey });

    for (const path of ["/mcp/%2e%2e/api/tasks", "/mcp/../api/tasks", "/mcp%2f..%2fapi%2ftasks"]) {
      const response = await rawRequest(proxy.base, path, { authorization: `Bearer ${accessKey}` }, "POST");
      expect(response.status, path).toBeGreaterThanOrEqual(400);
    }
    expect(upstream.requests).toEqual([]);
  });

  it("ids legitimos codificados seguem para a API do jeito que vieram, com a politica do mesmo caminho", async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    proxy = await startProxyServer({ apiServiceUrl: upstream.url });

    const response = await rawRequest(proxy.base, "/api/ai/connections/conn%3Aone%20x?after=1", session());

    expect(response.status).toBe(200);
    expect(upstream.requests.map((request) => request.path)).toEqual(["/api/ai/connections/conn%3Aone%20x?after=1"]);
    expect(proxy.authorized).toEqual([
      { userId: "user-1", sessionId: "session-1", resource: "agent", action: "read", targetUserId: undefined },
    ]);
  });
});
