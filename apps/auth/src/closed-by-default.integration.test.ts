/**
 * O auth montado como em producao (#545): o mesmo `startAuth`, com o ambiente que o manifesto entrega, atacado por fora por
 * HTTP. O `Host` vai por `node:http`, porque o `fetch` nao deixa escrevê-lo.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import type { Duplex } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ScryptPasswordHasher } from "./auth-core/password/scrypt-password-hasher";
import { startAuth, type RunningAuth } from "./composition-root";
import { RecordingAuthLogger } from "./common/logger";
import { getRuntimeEnv, type EnvSource, type RuntimeEnv } from "./config/env";
import { createAuthInternalServer } from "./server/internal-server";
import { startFakeHttpServer, type FakeHttpServer } from "./testing/fake-http-server";
import { createAuthTestDatabase, type AuthTestDatabase } from "./testing/sqlite-test-database";

const WEB_URL = "https://web.example.test";

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function env(databasePath: string, source: EnvSource = {}): RuntimeEnv {
  return getRuntimeEnv({
    NODE_ENV: "production",
    AUTH_DATABASE_PATH: databasePath,
    AUTH_WEB_APP_URL: WEB_URL,
    AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
    ...source,
  });
}

/** Um pedido com o `Host` escolhido; sem `host`, o do proprio endereco (loopback). */
function call(base: string, path: string, options: { method?: string; host?: string; headers?: Record<string, string>; body?: string } = {}) {
  const url = new URL(path, base);
  return new Promise<Answer>((resolve, reject) => {
    const request = httpRequest(
      url,
      { method: options.method ?? "GET", headers: { ...options.headers, ...(options.host === undefined ? {} : { host: options.host }) } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });
}

/** Os bytes como vao pelo fio: o que um cliente HTTP nao deixa escrever. */
function raw(base: string, request: string): Promise<string> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => socket.write(request));
    let answer = "";
    socket.on("data", (chunk) => (answer += chunk.toString("utf8")));
    socket.on("end", () => resolve(answer));
    socket.on("error", reject);
  });
}

describe("auth em producao", () => {
  let database: AuthTestDatabase;
  let runtime: RunningAuth;

  beforeAll(async () => {
    database = await createAuthTestDatabase();
    runtime = await startAuth(env(database.path), { port: 0, host: "127.0.0.1", logger: new RecordingAuthLogger() });
  });

  afterAll(async () => {
    await runtime?.close();
    await database?.close();
  });

  it("nao mostra a propria documentacao: 404, e nunca 401", async () => {
    for (const path of ["/docs", "/openapi.json", "/docs/", "/openapi.json/"]) {
      const answer = await call(runtime.url, path);
      expect(answer.status, path).toBe(404);
      expect(JSON.parse(answer.body), path).toEqual({ code: "not_found" });
    }
  });
});

/** Um auth com o seu banco, para olhar o que cada configuracao responde. */
async function startWith(source: EnvSource) {
  const database = await createAuthTestDatabase();
  const logger = new RecordingAuthLogger();
  const runtime = await startAuth(env(database.path, source), { port: 0, host: "127.0.0.1", logger });
  const status = async (host: string, path = "/.well-known/jwks.json") => (await call(runtime.url, path, { host })).status;
  return {
    url: runtime.url,
    logger,
    status,
    close: async () => {
      await runtime.close();
      await database.close();
    },
  };
}

/** Os nomes publicos que o manifesto de producao configura, com o dominio de teste. */
const PUBLIC_HOSTS = "auth.example.test,api.example.test";

describe("os nomes por que o auth responde", () => {
  let auth: Awaited<ReturnType<typeof startWith>>;
  beforeAll(async () => {
    auth = await startWith({ AUTH_PUBLIC_HOSTS: PUBLIC_HOSTS });
  });
  afterAll(async () => auth?.close());

  it.each([
    "auth.example.test",
    "api.example.test",
    "AUTH.Example.Test:443",
    "api.example.test.",
    "auth.braid.svc.cluster.local:3002",
    "auth.braid.svc:3002",
    "auth:3002",
    "127.0.0.1:3002",
    "localhost:3002",
    "[::1]:3002",
  ])("atende por %s", async (host) => {
    expect(await auth.status(host)).toBe(200);
  });

  it.each([
    "evil.test",
    "web.example.test",
    "example.test",
    "auth.example.test.evil.test",
    "evil.test.auth.example.test",
    "auth.example.test@evil.test",
    "10.42.0.17:3002",
    "host.docker.internal:3002",
    "main.braid.local:8443",
  ])("recusa o nome %j com 421", async (host) => {
    const answer = await call(auth.url, "/.well-known/jwks.json", { host });
    expect(answer.status).toBe(421);
    expect(JSON.parse(answer.body)).toEqual({ code: "misdirected_request" });
  });

  it("recusa o pedido sem `Host`", async () => {
    const answer = await raw(auth.url, "GET /.well-known/jwks.json HTTP/1.0\r\n\r\n");
    expect(answer.split("\r\n")[0]).toContain(" 421 ");
  });

  it("recusa o nome desconhecido em toda rota, e o X-Forwarded-Host nao muda isso", async () => {
    for (const [method, path] of [["POST", "/auth/login"], ["GET", "/api/tasks"], ["POST", "/mcp"], ["GET", "/nao-existe"], ["GET", "/docs"]] as const) {
      const answer = await call(auth.url, path, { method, host: "evil.test", headers: { "x-forwarded-host": "auth.example.test" } });
      expect(answer.status, path).toBe(421);
    }
    expect(auth.logger.records.map((record) => record.message ?? "").join("\n")).toContain("evil.test");
  });

  it("responde as sondas de saude por qualquer nome: o kubelet usa o IP do pod", async () => {
    for (const host of ["10.42.0.17:3002", "evil.test", "auth.example.test"]) {
      expect(await auth.status(host, "/health/live"), host).toBe(200);
      expect(await auth.status(host, "/health/ready"), host).toBe(200);
    }
  });
});

describe("producao sem a lista de nomes publicos", () => {
  it("vale os nomes do dominio do web, avisa no log e o login segue no ar", async () => {
    const auth = await startWith({});
    try {
      expect(await auth.status("auth.example.test")).toBe(200);
      expect(await auth.status("api.example.test")).toBe(200);
      expect(await auth.status("auth.braid.svc.cluster.local:3002")).toBe(200);
      expect(await auth.status("evil.test")).toBe(421);
      expect(auth.logger.records.map((record) => record.message ?? "").join("\n")).toMatch(/AUTH_PUBLIC_HOSTS/);
    } finally {
      await auth.close();
    }
  });

  it.each([
    ["o web nao mora em web.<dominio>", { AUTH_WEB_APP_URL: "https://braid.example.test" }],
    ["a lista nao teve o dominio trocado", { AUTH_PUBLIC_HOSTS: "auth.REPLACE_DOMAIN", AUTH_WEB_APP_URL: "http://localhost:3000" }],
  ])("e sem como saber os nomes (%s), atende todos e avisa no log", async (_, source) => {
    const auth = await startWith(source);
    try {
      expect(await auth.status("evil.test")).toBe(200);
      expect(auth.logger.records.map((record) => record.message ?? "").join("\n")).toMatch(/AUTH_PUBLIC_HOSTS.*qualquer nome/);
    } finally {
      await auth.close();
    }
  });
});

describe("fora de producao", () => {
  it("atende por qualquer nome, como os aliases do Caddy e o host do compose", async () => {
    const auth = await startWith({ NODE_ENV: "development", AUTH_PUBLIC_HOSTS: PUBLIC_HOSTS });
    try {
      for (const host of ["main.braid.local:8443", "auth.main.localhost:8080", "host.docker.internal:3002", "192.168.0.10:3002"]) {
        expect(await auth.status(host), host).toBe(200);
      }
      expect(auth.logger.records).toEqual([]);
    } finally {
      await auth.close();
    }
  });
});

/** O manifesto de producao como o deploy o entrega, com o dominio de teste no lugar de `REPLACE_DOMAIN`. */
const manifest = (file: string) => readFileSync(resolve(__dirname, "../../..", file), "utf8").replaceAll("REPLACE_DOMAIN", "example.test");

describe("os nomes que o manifesto de producao usa", () => {
  const apps = manifest("ops/production/apps.template.yaml");
  const authEnv = apps
    .split(/^---$/m)
    .find((doc) => doc.includes("kind: Deployment\n") && /^ {2}name: auth$/m.test(doc)) as string;
  const value = (name: string) => new RegExp(`- \\{name: ${name}, value: "?([^}"]*)"?\\}`).exec(authEnv)?.[1];

  it("atende cada Ingress que aponta para o auth e cada endereco que um servico usa para chama-lo", async () => {
    const ingress = manifest("ops/production/ingress.template.yaml")
      .split(/^---$/m)
      .filter((doc) => /service:\s+name: auth\b/.test(doc))
      .map((doc) => /- host: (\S+)/.exec(doc)?.[1] as string);
    const internal = [apps, manifest("ops/production/box-controller.yaml"), manifest("apps/web/Dockerfile")]
      .flatMap((text) => [...text.matchAll(/https?:\/\/(auth(?:\.[a-z0-9-]+)*(?::\d+)?)(?![-a-z0-9.])/g)].map((match) => match[1] as string));
    expect(ingress).toEqual(["api.example.test", "auth.example.test"]);
    expect(internal.length).toBeGreaterThanOrEqual(5);

    const auth = await startWith({ AUTH_PUBLIC_HOSTS: value("AUTH_PUBLIC_HOSTS"), AUTH_WEB_APP_URL: value("AUTH_WEB_APP_URL") });
    try {
      for (const host of new Set([...ingress, ...internal])) expect(await auth.status(host), host).toBe(200);
      // A lista e a do manifesto, e nao a que sai do dominio do web quando ela falta.
      expect(auth.logger.records).toEqual([]);
    } finally {
      await auth.close();
    }
  });
});

/**
 * Manda so os cabecalhos, prometendo um corpo que nunca chega, e devolve a primeira linha do que vier. Quem responde a isto
 * decidiu sem ler o corpo.
 */
function headersOnly(base: string, method: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  const { hostname, port } = new URL(base);
  const head = Object.entries({ host: "localhost", "content-type": "application/json", "content-length": "900", ...headers })
    .map(([name, value]) => `${name}: ${value}`)
    .join("\r\n");
  return new Promise((resolve) => {
    const socket = connect(Number(port), hostname, () => socket.write(`${method} ${path} HTTP/1.1\r\n${head}\r\n\r\n`));
    const done = (line: string) => {
      clearTimeout(waiting);
      socket.destroy();
      resolve(line);
    };
    const waiting = setTimeout(() => done("sem resposta: esperou o corpo"), 3_000);
    socket.on("data", (chunk) => done(chunk.toString("utf8").split("\r\n")[0] as string));
    socket.on("error", (error) => done(error.message));
  });
}

describe("quem nao se identificou", () => {
  let auth: Awaited<ReturnType<typeof startWith>>;
  beforeAll(async () => {
    auth = await startWith({});
  });
  afterAll(async () => auth?.close());

  const IDENTIFIED_ROUTES = [
    ["POST", "/api/tasks"],
    ["POST", "/api/tasks/daily-reading"],
    ["POST", "/api/artifacts"],
    ["PUT", "/api/requests/local/sessao"],
    ["PUT", "/api/ai/machines/mesa-linux"],
    ["POST", "/api/transcription-worker/deliver"],
    ["POST", "/api/deploy-report/runs"],
    ["PUT", "/api/deploy-report/runs/run-1/steps/unit/log"],
    ["POST", "/mcp"],
    ["POST", "/auth/access-keys"],
    ["POST", "/auth/share-link"],
    ["POST", "/auth/admin/invites"],
    ["POST", "/auth/logout-all"],
    ["POST", "/api/computer/wake"],
    ["POST", "/api/computer/screen-ticket"],
  ] as const;

  it.each(IDENTIFIED_ROUTES)("%s %s e recusado antes de o corpo ser lido", async (method, path) => {
    expect(await headersOnly(auth.url, method, path)).toBe("HTTP/1.1 401 Unauthorized");
  });

  it.each([
    ["POST", "/nao-existe"],
    ["POST", "/internal/run-tokens"],
    ["PUT", "/auth/me"],
  ])("%s %s, que nao existe, responde 404 sem ler o corpo", async (method, path) => {
    expect(await headersOnly(auth.url, method, path)).toBe("HTTP/1.1 404 Not Found");
  });

  it.each([
    ["um token de sessao falso", { authorization: "Bearer abc.def.ghi" }],
    ["uma chave de acesso desconhecida", { authorization: `Bearer bak_${"z".repeat(43)}` }],
    ["um token de execucao falso", { authorization: "Bearer abc.def.ghi.jkl" }],
    ["um link da agenda desconhecido", { "x-share-token": "nao-existe" }],
    ["uma chave de dispositivo desconhecida", { authorization: "Bearer bdk_nao-existe" }],
  ])("%s tambem e recusado antes do corpo", async (_, credential) => {
    for (const path of ["/api/tasks", "/api/transcription-worker/deliver"]) {
      expect(await headersOnly(auth.url, "POST", path, credential), path).toBe("HTTP/1.1 401 Unauthorized");
    }
  });
});

const PASSWORD = "Integration-password-42!";

async function seedMember(database: AuthTestDatabase): Promise<void> {
  const admin = database.open();
  await admin.query(
    "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'active',strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    ["user-1", "ana@example.test", "Ana", await new ScryptPasswordHasher().hash(PASSWORD)],
  );
  await admin.query("INSERT INTO user_roles (user_id,role_key) VALUES ($1,$2)", ["user-1", "member"]);
}

async function signIn(base: string): Promise<{ answer: Answer; token: string }> {
  const answer = await call(base, "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "ana@example.test", password: PASSWORD }),
  });
  return { answer, token: (JSON.parse(answer.body) as { accessToken: string }).accessToken };
}

describe("o cache e o tipo das respostas do auth", () => {
  const UPSTREAM_ANSWERS: Record<string, { status: number; body: string; headers?: Record<string, string> }> = {
    "/api/tasks": { status: 200, body: "[]", headers: { "content-type": "application/json" } },
    "/api/projects/mark-catalog": { status: 304, body: "", headers: { "cache-control": "private, no-cache", etag: '"versao"' } },
    "/api/agent-runs/run-1/stream": { status: 200, body: "data: {}\n\n", headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" } },
  };
  let auth: Awaited<ReturnType<typeof startWith>>;
  let upstream: FakeHttpServer;
  let token: string;
  let login: Answer;

  beforeAll(async () => {
    upstream = await startFakeHttpServer((request) => UPSTREAM_ANSWERS[request.path] ?? { status: 404, body: "" });
    database = await createAuthTestDatabase();
    await seedMember(database);
    const runtime = await startAuth(env(database.path, { API_SERVICE_URL: upstream.url }), {
      port: 0,
      host: "127.0.0.1",
      logger: new RecordingAuthLogger(),
    });
    auth = { url: runtime.url, close: () => runtime.close() } as typeof auth;
    ({ answer: login, token } = await signIn(auth.url));
  });
  let database: AuthTestDatabase;
  afterAll(async () => {
    await auth?.close();
    await database?.close();
    await upstream?.close();
  });

  const session = () => ({ authorization: `Bearer ${token}` });
  const cacheOf = (answer: Answer) => [answer.status, answer.headers["cache-control"], answer.headers["x-content-type-options"]];

  it("nao deixa guardar credencial, dado de pessoa nem recusa", async () => {
    expect(cacheOf(login)).toEqual([201, "no-store", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/auth/me", { headers: session() }))).toEqual([200, "no-store", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/auth/me"))).toEqual([401, "no-store", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/nao-existe"))).toEqual([404, "no-store", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/auth/me", { host: "evil.test" }))).toEqual([421, "no-store", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/health/live"))).toEqual([200, "no-store", "nosniff"]);
    // O que a API manda sem regra propria tambem sai sem cache.
    expect(cacheOf(await call(auth.url, "/api/tasks", { headers: session() }))).toEqual([200, "no-store", "nosniff"]);
  });

  it("a porta interna segue a mesma regra, no token e na recusa", async () => {
    const internal = createAuthInternalServer({
      issueRunToken: { execute: async () => ({ token: "t", expiresAt: new Date().toISOString() }) } as never,
      runRevocations: { revoke: async () => {} },
      logger: new RecordingAuthLogger(),
    });
    try {
      const url = await internal.listen(0);
      expect(cacheOf(await call(url, "/internal/run-tokens", { method: "POST" }))).toEqual([400, "no-store", "nosniff"]);
      expect(cacheOf(await call(url, "/nao-existe"))).toEqual([404, "no-store", "nosniff"]);
      expect(cacheOf(await call(url, "/internal/run-tokens", { host: "evil.test" }))).toEqual([403, "no-store", "nosniff"]);
    } finally {
      await internal.close();
    }
  });

  it("mantem a regra de quem ja tem a sua: JWKS, ETag e stream", async () => {
    const jwks = await call(auth.url, "/.well-known/jwks.json");
    expect(cacheOf(jwks)).toEqual([200, "public, max-age=300, stale-if-error=3600", "nosniff"]);
    const unchanged = await call(auth.url, "/.well-known/jwks.json", { headers: { "if-none-match": String(jwks.headers.etag) } });
    expect(cacheOf(unchanged)).toEqual([304, "public, max-age=300, stale-if-error=3600", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/api/projects/mark-catalog", { headers: session() }))).toEqual([304, "private, no-cache", "nosniff"]);
    expect(cacheOf(await call(auth.url, "/api/agent-runs/run-1/stream", { headers: session() }))).toEqual([200, "no-cache, no-transform", "nosniff"]);
  });
});

/**
 * A API de mentira do prazo: o stream manda um frame, espera `pause` e manda outro; a tela troca para WebSocket e so depois de
 * `pause` passa a devolver o que recebe. As duas respostas duram mais que o prazo de receber o pedido.
 */
async function startSlowApi(pause: number) {
  const server = createServer((request, response) => {
    request.resume();
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write("data: primeiro\n\n");
    setTimeout(() => response.end("data: ultimo\n\n"), pause);
  });
  const sockets = new Set<Duplex>();
  server.on("upgrade", (_request, socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    socket.pipe(socket);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/** Manda os cabecalhos e um pedaco do corpo, e para: a primeira linha que vier, ou o fim da conexao. */
function stalled(base: string, path: string, headers: Record<string, string> = {}): Promise<string> {
  const { hostname, port } = new URL(base);
  const head = Object.entries({ host: "localhost", "content-type": "application/json", "content-length": "900", ...headers })
    .map(([name, value]) => `${name}: ${value}`)
    .join("\r\n");
  return new Promise((done) => {
    const socket = connect(Number(port), hostname, () => socket.write(`POST ${path} HTTP/1.1\r\n${head}\r\n\r\n{"email":`));
    let answer = "";
    const finish = (line: string) => {
      clearTimeout(waiting);
      socket.destroy();
      done(line);
    };
    const waiting = setTimeout(() => finish("conexao aberta"), 5_000);
    socket.on("data", (chunk) => (answer += chunk.toString("utf8")));
    socket.on("end", () => finish(answer.split("\r\n")[0] as string));
    socket.on("error", (error) => finish(error.message));
  });
}

describe("o prazo para receber o pedido inteiro", () => {
  const PRAZO = 300;
  let database: AuthTestDatabase;
  let api: Awaited<ReturnType<typeof startSlowApi>>;
  let runtime: RunningAuth;
  let token: string;

  beforeAll(async () => {
    api = await startSlowApi(PRAZO * 4);
    database = await createAuthTestDatabase();
    await seedMember(database);
    runtime = await startAuth(env(database.path, { API_SERVICE_URL: api.url }), {
      port: 0,
      host: "127.0.0.1",
      logger: new RecordingAuthLogger(),
      requestTimeoutMs: PRAZO,
    });
    ({ token } = await signIn(runtime.url));
  });
  afterAll(async () => {
    await runtime?.close();
    await database?.close();
    await api?.close();
  });

  it("fecha quem para no meio do corpo, identificado ou no login", async () => {
    expect(await stalled(runtime.url, "/api/tasks", { authorization: `Bearer ${token}` })).toContain(" 408 ");
    expect(await stalled(runtime.url, "/auth/login")).toContain(" 408 ");
  });

  it("nao corta o stream, que dura mais que o prazo", async () => {
    const response = await fetch(`${runtime.url}/api/agent-runs/run-1/stream`, { headers: { authorization: `Bearer ${token}` } });
    expect(await response.text()).toBe("data: primeiro\n\ndata: ultimo\n\n");
  });

  it("nao corta a tela aberta por WebSocket", async () => {
    const issued = await fetch(`${runtime.url}/api/computer/screen-ticket`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    const { ticket } = (await issued.json()) as { ticket: string };
    const screen = await new Promise<Duplex>((done, fail) => {
      const upgrade = httpRequest(`${runtime.url}/api/computer/screen`, {
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-protocol": `binary, bilhete.${ticket}`,
          cookie: (issued.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
        },
      });
      upgrade.once("upgrade", (_response, socket) => done(socket));
      upgrade.once("response", (response) => fail(new Error(`recusado: ${response.statusCode}`)));
      upgrade.once("error", fail);
      upgrade.end();
    });

    await new Promise((done) => setTimeout(done, PRAZO * 4));
    const echoed = new Promise<string>((done) => screen.once("data", (chunk: Buffer) => done(chunk.toString("utf8"))));
    screen.write("ainda aqui");
    expect(await echoed).toBe("ainda aqui");
    screen.destroy();
  });
});

describe("o caminho que o servidor nao sabe decodificar", () => {
  it("sai sem cache, no formato de erro do auth e sem devolver o que chegou", async () => {
    const auth = await startWith({});
    try {
      const answer = await call(auth.url, "/%E0%A4%A");
      expect([answer.status, answer.headers["cache-control"], answer.headers["x-content-type-options"]]).toEqual([400, "no-store", "nosniff"]);
      expect(JSON.parse(answer.body)).toEqual({ code: "invalid_request" });
    } finally {
      await auth.close();
    }
  });
});
