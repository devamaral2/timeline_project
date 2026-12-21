import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProviderKey } from "@repo/agents";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import type { ProvidersDto } from "@repo/contracts/providers";
import { VAULT_KEY_NAMES, type VaultDto, type VaultEntryDto, type VaultKeyName } from "@repo/contracts/vault";
import { openUpToDateAppDatabase, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring, openSecret } from "@repo/vault/open";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { seedPerson, signIn, type Person } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { createDomainContext } from "../../apps/worker/src/domain";
import { createHttpKeyChecker } from "../../apps/worker/src/domain/vault-key-check/key-checker";

/**
 * O vault de ponta a ponta (ADR 0066) com duas pessoas: o auth de verdade na frente da API de verdade, a fila no `app.db`, o
 * contexto `domain` do worker e um servidor de mentira no lugar dos servicos. Uma nunca ve, apaga nem usa a chave da outra,
 * e nenhum valor salvo aparece em resposta, log, banco ou erro.
 */

const GATEWAY_KEY = "test-internal-service-key-32-bytes";
const pair = generateVaultKeyPair(1);
const keyring = loadVaultKeyring(pair.privateKey);

/** Todos comecam por este trecho: e o que a varredura final procura. */
const MARK = "sentinela";
const value = (who: string, name: string) => `sk-${MARK}-${who}-${name}-0123456789-${who.toUpperCase()}${name.slice(0, 2)}`;

/** O que o servico de mentira aceita. O resto ele recusa com 401, devolvendo a chave na mensagem, como um provedor faria. */
const accepted = new Set<string>();
const received: { path: string; key: string }[] = [];

let ctx: SqliteTestContext;
let dir: string;
let api: ApiTestApp;
let auth: TestApp;
let services: Server;
let appDatabase: SqliteDatabase;
let store: SqliteVaultKeyStore;
let stopWorker: () => Promise<void>;
let ana: Person;
let bruno: Person;
const responses: string[] = [];
const logs: string[] = [];

function captureLogs(): void {
  const keep = (...parts: unknown[]) => {
    logs.push(parts.map((part) => (part instanceof Error ? `${part.message}\n${part.stack}` : typeof part === "string" ? part : JSON.stringify(part))).join(" "));
  };
  for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation(keep);
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    vi.spyOn(stream, "write").mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      logs.push(String(chunk));
      return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof stream.write);
  }
}

beforeAll(async () => {
  captureLogs();
  services = createServer((request, response) => {
    const header = request.headers.authorization?.replace("Bearer ", "") ?? request.headers["x-api-key"];
    const key = String(header ?? "");
    received.push({ path: request.url ?? "", key });
    response.statusCode = accepted.has(key) ? 200 : 401;
    response.end(accepted.has(key) ? "{}" : `{"error":"invalid key ${key}"}`);
  });
  await new Promise<void>((resolve) => services.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(services.address() as AddressInfo).port}`;

  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "vault-flow-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  const catalog = new AgentsStore(openAgentsDatabase(agentsDatabasePath));
  await catalog.providerCatalog.publish([
    { id: "groq", name: "Groq", models: [{ id: "openai/gpt-oss-20b", name: "GPT OSS 20B", efforts: ["low", "medium", "high"] }] },
  ]);
  await catalog.database.close();
  api = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY, VAULT_PUBLIC_KEY: pair.publicKey },
    { agentsDatabasePath, logger: console },
  );
  auth = await createTestApp({ API_SERVICE_URL: api.url }, { ensureSigningKey: true });
  ana = await signIn(auth, await seedPerson(auth.core.database, "ana"));
  bruno = await signIn(auth, await seedPerson(auth.core.database, "bruno"));

  appDatabase = openUpToDateAppDatabase(ctx.path);
  store = new SqliteVaultKeyStore(appDatabase);
  const context = createDomainContext({
    database: appDatabase,
    logger: console,
    vault: {
      keyring,
      pollMs: 20,
      checker: createHttpKeyChecker({
        endpoints: Object.fromEntries(VAULT_KEY_NAMES.map((name) => [name, `${base}/${name}`])),
        // O provedor do catalogo confere pelo pi, com o endereco fixo dele; aqui a chamada vai para o servico de mentira.
        providers: (name, secret) =>
          checkProviderKey(name, secret, {
            fetch: async (input, init) => {
              const request = new Request(input, init);
              return fetch(`${base}/provider/${name}`, {
                method: request.method,
                headers: request.headers,
                ...(request.method === "GET" ? {} : { body: await request.text() }),
              });
            },
          }),
      }),
    },
  });
  for (const feature of context.features) feature.start();
  stopWorker = async () => {
    for (const feature of context.features) await feature.stop();
  };
}, 120_000);

afterAll(async () => {
  await stopWorker?.();
  appDatabase?.close();
  await auth?.close();
  await api?.close();
  await ctx?.stop();
  services?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function call(token: string, method: string, path: string, body?: unknown) {
  const response = await fetch(`${auth.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  responses.push(`${JSON.stringify([...response.headers])} ${text}`);
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

async function save(person: Person, name: VaultKeyName, secret: string): Promise<void> {
  expect((await call(person.accessToken, "PUT", `/api/ai/vault/${name}`, { value: secret })).status).toBe(202);
}

async function entry(person: Person, name: VaultKeyName): Promise<VaultEntryDto> {
  const response = await call(person.accessToken, "GET", "/api/ai/vault");
  expect(response.status).toBe(200);
  return (response.json as VaultDto).keys.find((item) => item.name === name) as VaultEntryDto;
}

const checked = (person: Person, name: VaultKeyName) =>
  vi.waitFor(async () => expect((await store.list(person.id)).filter((record) => record.name === name && record.awaitingCheck)).toEqual([]), { timeout: 15_000, interval: 20 });

/** Como uma execucao le a chave de uma pessoa (ticket 5/7): a valida, aberta com a pessoa e o nome da linha. */
async function usable(person: Person, name: VaultKeyName): Promise<string | undefined> {
  const stored = await store.findUsable(person.id, name);
  return stored && openSecret(keyring, { userId: stored.userId, name: stored.name }, stored);
}

describe("o vault com duas pessoas", () => {
  const anaFirst = value("ana", "openrouter");
  const brunoFirst = value("bruno", "openrouter");
  const anaGithub = value("ana", "github");

  it("cada uma salva, o worker confere com a chave dela, e cada uma ve e usa so a sua", async () => {
    for (const secret of [anaFirst, brunoFirst, anaGithub]) accepted.add(secret);
    await save(ana, "openrouter", anaFirst);
    await save(ana, "github", anaGithub);
    await save(bruno, "openrouter", brunoFirst);
    await Promise.all([checked(ana, "openrouter"), checked(ana, "github"), checked(bruno, "openrouter")]);

    expect((await entry(ana, "openrouter")).current).toMatchObject({ status: "valid", lastFour: anaFirst.slice(-4) });
    expect((await entry(bruno, "openrouter")).current).toMatchObject({ status: "valid", lastFour: brunoFirst.slice(-4) });
    expect(await entry(bruno, "github")).toEqual({ name: "github", current: null, candidate: null });
    expect(await usable(ana, "openrouter")).toBe(anaFirst);
    expect(await usable(bruno, "openrouter")).toBe(brunoFirst);
    expect(await usable(bruno, "github")).toBeUndefined();
    expect(received.map((request) => `${request.path} ${request.key}`).sort()).toEqual(
      [`/github ${anaGithub}`, `/openrouter ${anaFirst}`, `/openrouter ${brunoFirst}`].sort(),
    );
  });

  it("apagar so alcanca a propria chave, e o endereco e o corpo nao escolhem outra pessoa", async () => {
    expect((await call(bruno.accessToken, "DELETE", "/api/ai/vault/github")).status).toBe(204);
    expect((await call(bruno.accessToken, "DELETE", `/api/ai/vault/github?userId=${ana.id}`)).status).toBe(204);
    // O proxy do auth ja recusa um corpo que aponte outra pessoa.
    expect((await call(bruno.accessToken, "PUT", "/api/ai/vault/github", { value: value("bruno", "github"), userId: ana.id })).status).toBe(403);
    expect((await call(bruno.accessToken, "GET", `/api/ai/vault?userId=${ana.id}`)).json.keys.find((item: VaultEntryDto) => item.name === "github").current).toBeNull();
    expect(await usable(ana, "github")).toBe(anaGithub);
  });

  it("trocar por uma chave recusada mantem a anterior funcionando", async () => {
    const wrong = value("ana", "recusada");
    await save(ana, "openrouter", wrong);
    await checked(ana, "openrouter");
    expect(await entry(ana, "openrouter")).toMatchObject({ current: { status: "valid", lastFour: anaFirst.slice(-4) }, candidate: { status: "rejected", lastFour: wrong.slice(-4) } });
    expect(await usable(ana, "openrouter")).toBe(anaFirst);
  });

  it("apagar tira a chave de uso e a que esperava conferencia", async () => {
    await save(ana, "openrouter", value("ana", "pendente"));
    expect((await call(ana.accessToken, "DELETE", "/api/ai/vault/openrouter")).status).toBe(204);
    expect(await entry(ana, "openrouter")).toEqual({ name: "openrouter", current: null, candidate: null });
    expect(await usable(ana, "openrouter")).toBeUndefined();
    expect(await usable(bruno, "openrouter")).toBe(brunoFirst);
  });

  it("a chave de um provedor novo do catalogo e salva, conferida de ponta a ponta e liga o provedor so para a pessoa dela", async () => {
    const anaGroq = value("ana", "groq");
    accepted.add(anaGroq);
    expect((await call(ana.accessToken, "PUT", "/api/ai/vault/groq", { value: anaGroq })).status).toBe(202);
    await checked(ana, "groq" as VaultKeyName);

    const providers = async (person: Person) => (await call(person.accessToken, "GET", "/api/ai/providers")).json as ProvidersDto;
    expect((await providers(ana)).providers.find((provider) => provider.id === "groq")).toMatchObject({
      name: "Groq",
      connected: true,
      current: { status: "valid", lastFour: anaGroq.slice(-4) },
      candidate: null,
    });
    expect((await providers(bruno)).providers.find((provider) => provider.id === "groq")).toMatchObject({ connected: false, current: null, candidate: null });
    expect(received.map((request) => `${request.path} ${request.key}`)).toContain(`/provider/groq ${anaGroq}`);

    for (const name of ["azure", "nenhum"]) {
      expect((await call(ana.accessToken, "PUT", `/api/ai/vault/${name}`, { value: value("ana", name) })).status).toBe(404);
      expect((await call(ana.accessToken, "DELETE", `/api/ai/vault/${name}`)).status).toBe(404);
    }
  });

  it("a chave de acesso da propria pessoa nao lista, nao salva e nao apaga", async () => {
    const created = await call(ana.accessToken, "POST", "/auth/access-keys", { name: "agente da ana" });
    expect(created.status).toBe(201);
    const accessKey = (created.json as { key: string }).key;
    expect((await call(accessKey, "GET", "/api/ai/vault")).status).toBe(403);
    expect((await call(accessKey, "PUT", "/api/ai/vault/openrouter", { value: value("ana", "agente") })).status).toBe(403);
    expect((await call(accessKey, "DELETE", "/api/ai/vault/github")).status).toBe(403);
    expect(await usable(ana, "github")).toBe(anaGithub);
    // A chave de acesso criada tambem tem o valor dela na resposta do auth: nao e do vault e sai da varredura.
    responses.splice(responses.findIndex((response) => response.includes(accessKey)), 1);
  });

  it("nenhum valor salvo aparece em resposta, log, banco, fila ou erro", async () => {
    // Um corpo torto e um valor curto demais tambem nao voltam.
    const broken = await fetch(`${auth.url}/api/ai/vault/openai`, {
      method: "PUT",
      headers: { authorization: `Bearer ${ana.accessToken}`, "content-type": "application/json" },
      body: `{"value": sk-${MARK}-torto}`,
    });
    responses.push(await broken.text());
    expect(broken.status).toBeGreaterThanOrEqual(400);

    expect(received.length).toBeGreaterThanOrEqual(4);
    expect(responses.join("\n")).not.toContain(MARK);
    expect(`${logs.join("\n")} ${JSON.stringify(auth.logger)}`).not.toContain(MARK);
    const databases = [ctx.path, `${ctx.path}-wal`, join(dir, "agents.sqlite"), join(dir, "agents.sqlite-wal")].filter(existsSync);
    expect(databases.length).toBeGreaterThanOrEqual(2);
    for (const path of databases) expect(readFileSync(path).includes(MARK), path).toBe(false);
    expect(Buffer.concat(databases.map((path) => readFileSync(path))).includes("openrouter")).toBe(true);
  });
});
