import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, sign as signBytes, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ScryptPasswordHasher } from "../../auth-core/password/scrypt-password-hasher";
import { createTestApp, type TestApp } from "../../testing/create-test-app";

/**
 * A credencial de conta de servico do Kubernetes na porta interna do auth (ADR 0069), com um emissor do Kubernetes de mentira: ele
 * publica o JWKS e assina os tokens como o cluster. O auth real emite o token por execucao para o worker e recusa credencial
 * ausente, vencida, de outra audiencia, de outra conta de servico, de outro namespace ou assinada por outra chave. O pedido do
 * computador da pessoa (ADR 0064) passa pela mesma conferencia.
 */

const ISSUER = "https://kubernetes.default.svc.cluster.local";
const NAMESPACE = "braid";
const SERVICE_ACCOUNT = "braid-worker";
const AUDIENCE = "braid-auth";
const PASSWORD = "Integration-password-42!";

type Claims = Record<string, unknown>;

interface FakeKubernetesIssuer {
  url: string;
  sign(claims?: Claims, options?: { kid?: string; key?: KeyObject }): string;
  signWithOtherKey(claims?: Claims): string;
  close(): Promise<void>;
}

async function startFakeKubernetesIssuer(): Promise<FakeKubernetesIssuer> {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(key.publicKey.export({ format: "jwk" }) as object), kid: "k1", alg: "RS256", use: "sig" };
  const server: Server = createServer((request, response) => {
    if (request.url !== "/openid/v1/jwks") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const now = () => Math.floor(Date.now() / 1000);
  const sign = (claims: Claims = {}, options: { kid?: string; key?: KeyObject } = {}) => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: options.kid ?? "k1" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        iss: ISSUER,
        aud: [AUDIENCE],
        iat: now(),
        nbf: now(),
        exp: now() + 600,
        sub: `system:serviceaccount:${NAMESPACE}:${SERVICE_ACCOUNT}`,
        "kubernetes.io": { namespace: NAMESPACE, serviceaccount: { name: SERVICE_ACCOUNT, uid: "uid-1" } },
        ...claims,
      }),
    ).toString("base64url");
    const input = `${header}.${payload}`;
    const signature = signBytes("RSA-SHA256", Buffer.from(input), options.key ?? key.privateKey).toString("base64url");
    return `${input}.${signature}`;
  };
  return {
    url,
    sign,
    signWithOtherKey: (claims: Claims = {}) => sign(claims, { key: otherKey.privateKey }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("a credencial de servico do worker na porta interna do auth (ADR 0069)", () => {
  let issuer: FakeKubernetesIssuer;
  let app: TestApp;
  let userId: string;

  const internalUrl = () => (app.internalUrl as string).replace("0.0.0.0", "127.0.0.1");
  const request = { runId: "run-1", projectId: null, role: "researcher", destination: "app-mcp" } as const;

  async function insertActiveUser(): Promise<string> {
    const id = `user-${Math.random().toString(36).slice(2)}`;
    await app.core.database.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Pessoa',$3,'active',strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
      [id, `${id}@example.test`, await new ScryptPasswordHasher().hash(PASSWORD)],
    );
    return id;
  }

  const REFUSED: [string, string | undefined][] = [
    ["ausente", undefined],
    ["vencida", "expired"],
    ["de outra audiencia", "audience"],
    ["de outra conta de servico", "account"],
    ["de outro namespace", "namespace"],
    ["assinada por outra chave", "other-key"],
    ["com cabecalho malformado", "garbage"],
  ];

  function refusedCredential(kind: string | undefined): string | undefined {
    return (
      kind === undefined
      ? undefined
      : kind === "expired"
        ? issuer.sign({ exp: Math.floor(Date.now() / 1000) - 60 })
        : kind === "audience"
          ? issuer.sign({ aud: ["braid-api"] })
          : kind === "account"
            ? issuer.sign({
                sub: `system:serviceaccount:${NAMESPACE}:outro-worker`,
                "kubernetes.io": { namespace: NAMESPACE, serviceaccount: { name: "outro-worker", uid: "uid-2" } },
              })
            : kind === "namespace"
              ? issuer.sign({
                  sub: `system:serviceaccount:outro:${SERVICE_ACCOUNT}`,
                  "kubernetes.io": { namespace: "outro", serviceaccount: { name: SERVICE_ACCOUNT, uid: "uid-3" } },
                })
              : kind === "other-key"
                ? issuer.signWithOtherKey()
                : "isto.nao.e.jwt"
    );
  }

  const askWith = (credential: string | undefined, body: object = {}) =>
    fetch(`${internalUrl()}/internal/run-tokens`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }),
      },
      body: JSON.stringify({ userId, ...request, ...body }),
    });

  beforeAll(async () => {
    issuer = await startFakeKubernetesIssuer();
    app = await createTestApp(
      {
        NODE_ENV: "production",
        AUTH_WORKER_TOKEN_ISSUER: ISSUER,
        AUTH_WORKER_TOKEN_JWKS_URL: `${issuer.url}/openid/v1/jwks`,
        AUTH_WORKER_NAMESPACE: NAMESPACE,
        AUTH_WORKER_SERVICE_ACCOUNT: SERVICE_ACCOUNT,
      },
      { ensureSigningKey: true, internalPort: 0 },
    );
    userId = await insertActiveUser();
  });

  afterAll(async () => {
    await app?.close();
    await issuer?.close();
  });

  it("emite para o worker com a credencial valida, inclusive complementada pelo JWKS do cluster", async () => {
    const response = await askWith(issuer.sign());

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token?: unknown; expiresIn?: unknown };
    expect(typeof body.token).toBe("string");
    expect(body.expiresIn).toBe(600);
  });

  it.each(REFUSED)("recusa credencial %s, sem emitir token", async (_name, kind) => {
    const response = await askWith(refusedCredential(kind));

    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
  });

  it.each(REFUSED)("recusa o aviso de execucao parada com a credencial %s", async (_name, kind) => {
    const credential = refusedCredential(kind);
    const response = await fetch(`${internalUrl()}/internal/run-tokens/revoke`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }) },
      body: JSON.stringify({ userId, runId: "run-1", resumable: false }),
    });

    expect(response.status).toBe(401);
  });

  const COMPUTER_REQUESTS = [
    ["/internal/computers/uses", 200],
    ["/internal/computers/uses/release", 204],
  ] as const;
  const askComputer = (path: string, credential: string | undefined, base = internalUrl()) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }) },
      body: JSON.stringify({ userId, useId: "run-1" }),
    });

  it.each(REFUSED)("recusa o pedido de computador com a credencial %s", async (_name, kind) => {
    for (const [path] of COMPUTER_REQUESTS) {
      const response = await askComputer(path, refusedCredential(kind));
      expect(response.status, path).toBe(401);
      expect(await response.text(), path).toBe("");
    }
  });

  it("atende o pedido de computador do worker, e a porta publica nao tem a rota nem com a credencial dele", async () => {
    for (const [path, status] of COMPUTER_REQUESTS) {
      expect((await askComputer(path, issuer.sign())).status, path).toBe(status);
      expect((await askComputer(path, issuer.sign(), app.url)).status, path).toBe(404);
    }
  });

  it("a credencial nao vale como sessao publica, e a rota de emissao continua 404 na porta publica", async () => {
    const response = await fetch(`${app.url}/internal/run-tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${issuer.sign()}` },
      body: JSON.stringify({ userId, ...request }),
    });
    expect(response.status).toBe(404);

    const task = await fetch(`${app.url}/api/tasks`, { headers: { authorization: `Bearer ${issuer.sign()}` } });
    expect(task.status).toBe(401);
  });
});
