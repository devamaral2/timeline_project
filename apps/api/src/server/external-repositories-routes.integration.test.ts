import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PUBLIC_REPOSITORY_CODE, UNKNOWN_REPOSITORY_VISIBILITY_CODE, type ChosenRepositoriesDto } from "@repo/contracts/external-writes";
import { chosenRepositoriesSchema, chosenRepositorySchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/** Os repositorios em que o agente trabalha sozinho (ADR 0095) pela API de verdade: quem entra, o aviso e de quem e cada escolha. */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let github: ReturnType<typeof createServer>;
/** O que o GitHub de mentira recebeu: o caminho e a credencial, que nao pode haver. */
let asked: { path: string; authorization: string | undefined }[] = [];

/** `ana/aberto` e publico; `ana/limite` estoura o limite; o resto o GitHub nao mostra sem chave (404). */
function answer(path: string): { status: number; body?: unknown } {
  if (path === "/repos/ana/aberto") return { status: 200, body: { private: false } };
  if (path === "/repos/ana/limite") return { status: 403, body: { message: "rate limit" } };
  if (path === "/repos/ana/mudou") return { status: 301 };
  return { status: 404, body: { message: "Not Found" } };
}

beforeAll(async () => {
  github = createServer((request, response) => {
    asked.push({ path: request.url ?? "", authorization: request.headers.authorization });
    const { status, body } = answer(request.url ?? "");
    response.writeHead(status, { "content-type": "application/json", ...(status === 301 ? { location: "/repos/ana/aberto" } : {}) }).end(body ? JSON.stringify(body) : undefined);
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { githubApiUrl: `http://127.0.0.1:${(github.address() as AddressInfo).port}` });
}, 120_000);

beforeEach(async () => {
  asked = [];
  await ctx.reset();
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  github?.closeAllConnections();
  github?.close();
});

async function call(method: string, path: string, { headers = as("ana"), body }: { headers?: Record<string, string | undefined>; body?: unknown } = {}) {
  const merged: Record<string, string | undefined> = { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) };
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: Object.fromEntries(Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const choose = (repository: string, { user = "ana", confirmed }: { user?: string; confirmed?: boolean } = {}) =>
  call("PUT", `/api/ai/repositories/${repository}`, { headers: as(user), body: confirmed === undefined ? {} : { confirmed } });
const remove = (repository: string, user = "ana") => call("DELETE", `/api/ai/repositories/${repository}`, { headers: as(user) });
const list = async (user = "ana") => {
  const response = await call("GET", "/api/ai/repositories", { headers: as(user) });
  expect(response.status).toBe(200);
  expect(chosenRepositoriesSchema.safeParse(response.json).error).toBeUndefined();
  return (response.json as ChosenRepositoriesDto).repositories.map(({ createdAt, ...rest }) => rest);
};
const rows = async () =>
  (await ctx.query("SELECT user_id, service, operation, target, created_by, created_at FROM external_write_permissions ORDER BY user_id, target")).rows;

describe("escolher, listar e remover", () => {
  it("grava pessoa, servico, operacao, destino em minusculas, quem criou e quando", async () => {
    const saved = await choose("Ana/App");

    expect(saved.status).toBe(200);
    expect(chosenRepositorySchema.safeParse(saved.json).error).toBeUndefined();
    expect(saved.json).toMatchObject({ repository: "ana/app", public: false });
    expect(await rows()).toEqual([
      { user_id: "ana", service: "github", operation: "chosen_repository", target: "ana/app", created_by: "ana", created_at: saved.json.createdAt },
    ]);
    expect(await list()).toEqual([{ repository: "ana/app", public: false }]);
    expect(asked).toEqual([{ path: "/repos/ana/app", authorization: undefined }]);
  });

  it("escolher de novo nao duplica, e remover o que nao esta escolhido nao e erro", async () => {
    const first = await choose("ana/app");
    expect((await choose("ANA/APP")).json.createdAt).toBe(first.json.createdAt);
    expect(await rows()).toHaveLength(1);

    expect((await remove("Ana/App")).status).toBe(204);
    expect(await list()).toEqual([]);
    expect((await remove("ana/app")).status).toBe(204);
  });

  it("uma pessoa nao ve nem remove a escolha de outra", async () => {
    await choose("ana/app");
    await choose("bia/app", { user: "bia" });

    expect(await list()).toEqual([{ repository: "ana/app", public: false }]);
    expect(await list("bia")).toEqual([{ repository: "bia/app", public: false }]);
    expect((await remove("ana/app", "bia")).status).toBe(204);
    expect(await list()).toEqual([{ repository: "ana/app", public: false }]);
  });

  it("um repositorio publico so e gravado depois de a pessoa confirmar o aviso", async () => {
    const warned = await choose("ana/aberto");
    expect(warned.status).toBe(409);
    expect(warned.json.code).toBe(PUBLIC_REPOSITORY_CODE);
    expect(warned.json.error).toContain("publicar nele sem perguntar");
    expect(await rows()).toEqual([]);

    expect((await choose("ana/aberto", { confirmed: true })).status).toBe(200);
    expect(await list()).toEqual([{ repository: "ana/aberto", public: true }]);
  });

  // O redirecionamento (repositorio renomeado) nao e seguido: a resposta seria a de outro destino.
  it.each(["ana/limite", "ana/mudou"])("sem conseguir conferir (%s), tambem pede a confirmacao", async (repository) => {
    const warned = await choose(repository);
    expect(warned.status).toBe(409);
    expect(warned.json.code).toBe(UNKNOWN_REPOSITORY_VISIBILITY_CODE);
    expect(await rows()).toEqual([]);

    expect((await choose(repository, { confirmed: true })).json).toMatchObject({ public: null });
    expect(asked.map((request) => request.path)).toEqual([`/repos/${repository}`, `/repos/${repository}`]);
  });

  it.each(["ana/..%2Fuser", "-ana/app", "ana/a%20b", "an%C3%A1/app", `ana/${"a".repeat(101)}`])("recusa %s sem gravar nem perguntar ao GitHub", async (repository) => {
    expect((await choose(repository)).status).toBeGreaterThanOrEqual(400);
    expect((await choose(repository)).status).toBeLessThan(500);
    expect(await rows()).toEqual([]);
    expect(asked).toEqual([]);
  });

  it.each([{ confirmed: "sim" }, { confirmed: true, userId: "bia" }, []])("recusa o corpo %j com 400", async (body) => {
    expect((await call("PUT", "/api/ai/repositories/ana/app", { body })).status).toBe(400);
    expect(await rows()).toEqual([]);
  });
});

describe("so a sessao entra", () => {
  const operations = [
    ["GET", "/api/ai/repositories"],
    ["PUT", "/api/ai/repositories/ana/outro"],
    ["DELETE", "/api/ai/repositories/ana/app"],
  ] as const;

  it.each<[string, Record<string, string | undefined>, number]>([
    ["a chave de acesso", as("ana", { credential: "access-key" }), 403],
    ["a chave de dispositivo", as("ana", { credential: "device-key", permission: "transcription:work" }), 403],
    ["o link publico", as("ana", { credential: "share-link" }), 403],
    ["o token de execucao", as("ana", { credential: "run-token", runId: "run-1" }), 403],
    ["sem o cracha do auth", { "x-auth-user-id": "ana", "x-auth-credential": "session" }, 401],
  ])("%s e recusada em ler, escolher e remover", async (_case, headers, status) => {
    await choose("ana/app");
    asked = [];

    for (const [method, path] of operations) {
      const response = await call(method, path, { headers, ...(method === "PUT" ? { body: { confirmed: true } } : {}) });
      expect(response.status, `${method} ${path}`).toBe(status);
    }
    expect((await rows()).map((row) => (row as { target: string }).target)).toEqual(["ana/app"]);
    expect(asked).toEqual([]);
  });
});
