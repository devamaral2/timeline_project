import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { CREDENTIAL_HEADER } from "@repo/contracts/access-key";
import { DEVICE_PERMISSIONS_HEADER } from "@repo/contracts/device-key";
import { ACCESS_MODE_HEADER, SHARED_ACCESS_MODE } from "@repo/contracts/share-link";
import { VAULT_KEY_NAMES, VAULT_NOT_READY_CODE, type VaultDto, type VaultEntryDto } from "@repo/contracts/vault";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sanitize } from "@repo/sanitizer";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VAULT_SAVES_PER_HOUR } from "../features/vault-keys/vault-keys.usecase";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/** As rotas do vault (ADR 0066) pela API de verdade: quem entra, o que volta e o que nunca volta. */

const GATEWAY_KEY = "vault-routes-gateway-key-with-32-characters";
/** Uma publica fixa: a API e os testes dela nao geram nem abrem par nenhum. */
const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";
const SECRET = "sk-sentinela-da-rota-0123456789abcdef";

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let agentsDatabasePath: string;

const env = (publicKey: string) => ({
  API_DATABASE_PATH: ctx.path,
  AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
  VAULT_PUBLIC_KEY: publicKey,
});

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "vault-routes-"));
  agentsDatabasePath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsDatabasePath).close();
  app = await createApiTestApp(env(PUBLIC_KEY), { agentsDatabasePath });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

interface Options {
  headers?: Record<string, string | undefined>;
  body?: unknown;
  raw?: string;
  on?: ApiTestApp;
}

/** Por padrao, a sessao de `ana` como o auth a encaminha. Um cabecalho `undefined` sai do pedido. */
async function call(method: string, path: string, { headers = {}, body, raw, on = app }: Options = {}) {
  const sent = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const merged: Record<string, string | undefined> = {
    "x-auth-gateway-key": GATEWAY_KEY,
    "x-auth-user-id": "ana",
    [CREDENTIAL_HEADER]: "session",
    ...(sent === undefined ? {} : { "content-type": "application/json" }),
    ...headers,
  };
  const response = await fetch(`${on.url}${path}`, {
    method,
    headers: Object.fromEntries(Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    body: sent,
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : undefined };
}

const list = async (userId = "ana") => (await call("GET", "/api/ai/vault", { headers: { "x-auth-user-id": userId } })).json as VaultDto;
const save = (name: string, value: unknown, options: Options = {}) => call("PUT", `/api/ai/vault/${name}`, { body: { value }, ...options });
const entry = (vault: VaultDto, name: string) => vault.keys.find((item) => item.name === name) as VaultEntryDto;
const storedRows = async () => (await ctx.query("SELECT * FROM vault_keys")).rows;

describe("salvar, listar e apagar", () => {
  it("a lista traz um item por nome, vazio no comeco", async () => {
    const vault = await list();
    expect(vault.ready).toBe(true);
    expect(vault.keys).toEqual(VAULT_KEY_NAMES.map((name) => ({ name, current: null, candidate: null })));
  });

  it("a chave salva fica conferindo, so com os 4 ultimos caracteres, e nenhuma resposta a traz", async () => {
    const saved = await save("openai", `  ${SECRET}\n`);
    expect(saved.status).toBe(202);
    expect(saved.json).toMatchObject({
      name: "openai",
      current: null,
      candidate: { lastFour: "cdef", status: "checking", checkFailed: false, checkedAt: null },
    });

    const listed = await call("GET", "/api/ai/vault");
    expect(entry(listed.json, "openai")).toEqual(saved.json);
    for (const text of [saved.text, listed.text]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(SECRET.slice(0, -4));
    }
    // No banco, so o texto cifrado: os 4 ultimos sao o unico trecho em claro.
    const rows = await storedRows();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("sentinela");
    expect(Buffer.from((rows[0] as { ciphertext: Uint8Array }).ciphertext).includes("sentinela")).toBe(false);
  });

  it("o sanitizador de dado sensivel fica fora do vault: uma chave que ele recusaria e salva", async () => {
    // Montada em partes, para nenhum varredor de segredos a ler no repositorio.
    const realistic = ["sk", "Zq7Rk2Vn9Xc4Lm8Tb3Hw6Pd1"].join("-");
    expect(sanitize(realistic).ok).toBe(false);
    const saved = await save("openai", realistic);
    expect(saved.status).toBe(202);
    expect(saved.text).not.toContain(realistic);
  });

  it("uma chave com menos de 20 caracteres nao mostra nenhum", async () => {
    expect((await save("exa", "a".repeat(19))).json.candidate.lastFour).toBeNull();
    expect((await save("exa", "a".repeat(20))).json.candidate.lastFour).toBe("aaaa");
  });

  it("apagar remove a chave e so a de quem pede", async () => {
    await save("openai", SECRET);
    await save("openai", SECRET, { headers: { "x-auth-user-id": "bia" } });

    expect((await call("DELETE", "/api/ai/vault/openai", { headers: { "x-auth-user-id": "bia" } })).status).toBe(204);
    expect(entry(await list("bia"), "openai").candidate).toBeNull();
    expect(entry(await list(), "openai").candidate).not.toBeNull();
    expect((await call("DELETE", "/api/ai/vault/openai")).status).toBe(204);
    expect(await storedRows()).toEqual([]);
  });

  it("um nome fora da lista e 404, sem repetir o que veio", async () => {
    for (const method of ["PUT", "DELETE"]) {
      const response = await call(method, `/api/ai/vault/${SECRET}`, method === "PUT" ? { body: { value: SECRET } } : {});
      expect(response.status).toBe(404);
      expect(response.text).not.toContain("sentinela");
    }
    expect(await storedRows()).toEqual([]);
  });

  it.each([
    ["sem corpo", undefined],
    ["sem a chave", {}],
    ["curta demais", { value: "1234567" }],
    ["com espaco no meio", { value: `${SECRET} x` }],
    ["com caractere fora do ASCII", { value: `${SECRET}é` }],
    ["que nao e texto", { value: 123456789 }],
    ["longa demais", { value: "a".repeat(4097) }],
    ["que escolhe outra pessoa", { value: SECRET, userId: "bia" }],
    ["que escolhe um endereco", { value: SECRET, url: "http://example.com" }],
  ])("recusa a chave %s com 400, sem a repetir e sem gravar", async (_case, body) => {
    const response = await call("PUT", "/api/ai/vault/openai", body === undefined ? {} : { body });
    expect(response.status).toBe(400);
    expect(response.text).not.toContain("sentinela");
    expect(await storedRows()).toEqual([]);
  });

  it.each([
    ["JSON quebrado", `{"value": "${SECRET}`],
    ["a chave sem JSON", SECRET],
  ])("um corpo com %s nao volta na mensagem de erro", async (_case, raw) => {
    const response = await call("PUT", "/api/ai/vault/openai", { raw });
    expect(response.status).toBe(400);
    expect(response.text).not.toContain("sentinela");
  });

  it("o limite de gravacoes por hora responde 429 com a espera, por pessoa", async () => {
    for (let saves = 0; saves < VAULT_SAVES_PER_HOUR; saves += 1) expect((await save("openai", SECRET)).status).toBe(202);
    const limited = await save("openai", SECRET);
    expect(limited.status).toBe(429);
    expect(limited.json.retryAfterSeconds).toBeGreaterThan(3500);
    expect(limited.json.retryAfterSeconds).toBeLessThanOrEqual(3600);
    expect(limited.text).not.toContain("sentinela");
    expect((await save("openai", SECRET, { headers: { "x-auth-user-id": "bia" } })).status).toBe(202);
  });
});

describe("so a sessao entra", () => {
  const operations = [
    ["GET", "/api/ai/vault"],
    ["PUT", "/api/ai/vault/openai"],
    ["DELETE", "/api/ai/vault/openai"],
  ] as const;

  it.each<[string, Record<string, string | undefined>, number]>([
    ["a chave de acesso", { [CREDENTIAL_HEADER]: "access-key" }, 403],
    ["a chave de dispositivo", { [CREDENTIAL_HEADER]: "device-key", [DEVICE_PERMISSIONS_HEADER]: "transcription:work" }, 403],
    ["o link da agenda", { [CREDENTIAL_HEADER]: "share-link", [ACCESS_MODE_HEADER]: SHARED_ACCESS_MODE }, 403],
    // O MCP e o worker falam com a API com a chave do gateway e sem dizer credencial: e o que o token de execucao alcanca.
    ["uma chamada interna (token de execucao)", { [CREDENTIAL_HEADER]: undefined }, 403],
    ["uma credencial desconhecida", { [CREDENTIAL_HEADER]: "outra" }, 403],
    ["quem nao passou pelo gateway", { "x-auth-gateway-key": undefined }, 401],
  ])("%s e recusada em listar, salvar e apagar", async (_case, headers, status) => {
    for (const [method, path] of operations) {
      const response = await call(method, path, { headers, ...(method === "PUT" ? { body: { value: SECRET } } : {}) });
      expect(response.status, `${method} ${path}`).toBe(status);
    }
    expect(await storedRows()).toEqual([]);
  });
});

describe("sem o par do vault", () => {
  it.each([
    ["sem a chave publica", ""],
    ["com a chave publica fora do formato", "nao-e-uma-chave"],
  ])("%s, a resposta diz que o vault nao esta pronto e nada e gravado", async (_case, publicKey) => {
    const unready = await createApiTestApp(env(publicKey), { agentsDatabasePath });
    try {
      expect((await call("GET", "/api/ai/vault", { on: unready })).json.ready).toBe(false);
      const saved = await save("openai", SECRET, { on: unready });
      expect(saved.status).toBe(503);
      expect(saved.json.code).toBe(VAULT_NOT_READY_CODE);
      expect(saved.text).not.toContain("sentinela");
      expect(await storedRows()).toEqual([]);
      // Apagar nao depende do par.
      expect((await call("DELETE", "/api/ai/vault/openai", { on: unready })).status).toBe(204);
    } finally {
      await unready.close();
    }
  });
});
