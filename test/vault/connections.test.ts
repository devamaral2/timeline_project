import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ComposioConnectionsDto, ComposioToolkitDetailDto, ComposioToolkitDto, StartComposioConnectionResult } from "@repo/contracts";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { sealedCredentialsName } from "@repo/connections";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { sql } from "@repo/sqlite";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fixedModels } from "../../apps/worker/src/agents/model-choice/testing";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * As Conexoes com a chave do Composio de cada pessoa (spec #435, #476): a API de verdade, a caixa do `agents.db`, o worker de
 * verdade e o SDK do Composio contra um Composio de mentira em `127.0.0.1`, com um projeto por chave. Cada pessoa ve so as
 * proprias contas e o proprio catalogo, e quem nao tem chave nao usa a de ninguem nem a do ambiente.
 */

const ANA_KEY = "ck_ana_de_mentira_0123456789";
const BIA_KEY = "ck_bia_de_mentira_9876543210";
const OLD_KEY = "ck_instalacao_de_mentira_abcdefgh";
const EXA_KEY = "exa_de_mentira_1122334455";
const pair = generateVaultKeyPair(1);

/** O projeto do Composio de cada chave: as contas e o catalogo dele. */
const PROJECTS: Record<string, { account: string; toolkits: string[] }> = {
  [ANA_KEY]: { account: "ca_ana", toolkits: ["gmail", "notion", "exa"] },
  [BIA_KEY]: { account: "ca_bia", toolkits: ["github"] },
  [OLD_KEY]: { account: "ca_antiga", toolkits: ["slack"] },
};

let server: Server;
let seam: ApiWorkerSeam;
let vault: SqliteVaultKeyStore;
const calls: { key: string; method: string; path: string; search: URLSearchParams; body: string }[] = [];
/** O que o Composio responde a criacao de uma conta por chave; o teste a segura para olhar a caixa de pedidos no meio. */
let createAccount: () => Promise<{ status: number; payload: unknown }>;
const refused = new Set<string>();
const logs: string[] = [];

const meta = (slug: string) => ({ logo: "", description: `Serviço ${slug}`, categories: [], tools_count: 1, triggers_count: 0, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", available_versions: [] });
const keyField = { name: "generic_api_key", displayName: "Exa API Key", description: "Your Exa API key", type: "string", required: true, is_secret: true };
/** O `exa` so se liga por chave: o Composio nao tem login para ele. */
const toolkit = (slug: string) => ({
  name: slug.toUpperCase(),
  slug,
  meta: meta(slug),
  is_local_toolkit: false,
  auth_schemes: [slug === "exa" ? "API_KEY" : "OAUTH2"],
  composio_managed_auth_schemes: slug === "exa" ? [] : ["OAUTH2"],
  no_auth: false,
  auth_config_details: slug === "exa"
    ? [{ name: "exa_key", mode: "API_KEY", fields: { auth_config_creation: { required: [], optional: [] }, connected_account_initiation: { required: [keyField], optional: [] } } }]
    : [],
  enabled: true,
});

const account = (id: string, slug: string) => ({
  id,
  word_id: null,
  alias: null,
  user_id: "x",
  status: "ACTIVE",
  status_reason: null,
  toolkit: { slug },
  auth_config: { id: "ac_1", auth_scheme: "OAUTH2", is_composio_managed: true, is_disabled: false },
  is_disabled: false,
  created_at: "2026-12-02T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
});

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const key = String(request.headers["x-api-key"]);
    let body = "";
    for await (const chunk of request) body += chunk;
    calls.push({ key, method: request.method ?? "", path: url.pathname, search: url.searchParams, body });
    const send = (status: number, payload: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" });
      response.end(JSON.stringify(payload));
    };
    const project = PROJECTS[key];
    if (!project || refused.has(key)) return send(401, { error: { message: `Invalid API key: ${key}`, code: 10401, status: 401, slug: "x", request_id: "r" } });
    const page = (items: unknown[]) => ({ items, next_cursor: null, total_pages: 1, total_items: items.length, current_page: 1 });
    if (request.method === "POST" && url.pathname.endsWith("/connected_accounts")) {
      const { status, payload } = await createAccount();
      return send(status, payload);
    }
    if (request.method === "POST" && url.pathname.endsWith("/auth_configs")) {
      return send(201, { toolkit: { slug: "exa" }, auth_config: { id: "ac_exa", auth_scheme: "API_KEY", is_composio_managed: false } });
    }
    if (url.pathname.endsWith("/auth_configs")) return send(200, page([]));
    if (url.pathname.endsWith("/connected_accounts")) return send(200, page([account(project.account, project.toolkits[0] ?? "")]));
    if (url.pathname.endsWith("/tools")) {
      const slug = url.searchParams.get("toolkit_slug") ?? "";
      return send(200, page([{ slug: `${slug.toUpperCase()}_LIST`, name: `list ${project.account}`, description: "lista", tags: [], input_parameters: {} }]));
    }
    if (url.pathname.endsWith("/toolkits") || url.pathname.endsWith("/toolkits/multi")) return send(200, page(project.toolkits.map(toolkit)));
    const slug = url.pathname.split("/").at(-1) ?? "";
    if (project.toolkits.includes(slug)) return send(200, toolkit(slug));
    return send(404, { error: { message: "not found", code: 404, status: 404, slug: "x", request_id: "r" } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("COMPOSIO_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  // A chave que a instalacao tinha nao serve a ninguem.
  vi.stubEnv("COMPOSIO_API_KEY", OLD_KEY);
  seam = await startApiWorkerSeam({ apiEnv: { VAULT_PUBLIC_KEY: pair.publicKey } });
  const { faux, model, streamFn } = await createFauxModel();
  faux.setResponses([]);
  // O guia e escrito com o modelo da pessoa (spec #434, #480); aqui o modelo e o roteirizado, sem rede.
  const models = fixedModels({ provider: "groq", model: "groq-de-mentira", resolveModel: async () => ({ model, streamFn }) });
  await seam.startWorker({
    resolved: { faux, model, streamFn } as Awaited<ReturnType<typeof createFauxModel>>,
    vaultKeyring: loadVaultKeyring(pair.privateKey),
    models,
    warnings: logs,
  });
  vault = new SqliteVaultKeyStore(seam.appDb.db);
  const publicKey = loadVaultPublicKey(pair.publicKey);
  for (const [userId, value, modelKey] of [["ana", ANA_KEY, "gsk-ana-de-mentira-0123"], ["bia", BIA_KEY, "gsk-bia-de-mentira-9876"]] as const) {
    const now = new Date();
    await vault.saveCandidate({ userId, name: "composio", sealed: sealSecret(publicKey, { userId, name: "composio" }, value), lastFour: value.slice(-4), now, limit: { max: 50, windowMs: 3_600_000 } });
    await vault.saveCandidate({ userId, name: "groq", sealed: sealSecret(publicKey, { userId, name: "groq" }, modelKey), lastFour: modelKey.slice(-4), now, limit: { max: 50, windowMs: 3_600_000 } });
    for (const due of await vault.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) await vault.accept(due.id, new Date());
  }
}, 60_000);

beforeEach(() => {
  calls.length = 0;
  refused.clear();
  createAccount = async () => ({ status: 201, payload: { id: "ca_exa", connectionData: { authScheme: "API_KEY", val: { status: "ACTIVE" } } } });
});

afterAll(async () => {
  await seam.stopWorkers();
  await seam.close();
  await new Promise((resolve) => server.close(resolve));
  vi.unstubAllEnvs();
});

const get = <T>(userId: string, path: string) => seam.call<T>(userId, "GET", `/api/ai/connections${path}`);

describe("as Conexoes com a chave de cada pessoa", () => {
  it("cada uma ve so as proprias contas e o proprio catalogo", async () => {
    const [ana, bia] = [await get<ComposioConnectionsDto>("ana", ""), await get<ComposioConnectionsDto>("bia", "")];
    expect(ana.json.configured).toBe(true);
    expect(ana.json.connections.map((each) => each.id)).toEqual(["ca_ana"]);
    expect(bia.json.connections.map((each) => each.id)).toEqual(["ca_bia"]);

    const [anaCatalog, biaCatalog] = [await get<ComposioToolkitDto[]>("ana", "/toolkits"), await get<ComposioToolkitDto[]>("bia", "/toolkits")];
    expect(anaCatalog.json.map((each) => each.slug)).toEqual(["gmail", "notion", "exa"]);
    expect(biaCatalog.json.map((each) => each.slug)).toEqual(["github"]);

    // Cada pedido foi ao Composio com a chave de quem pediu, e pede todas as contas do projeto dela, tambem as ligadas fora do app.
    expect(new Set(calls.map((call) => call.key))).toEqual(new Set([ANA_KEY, BIA_KEY]));
    for (const call of calls.filter((each) => each.path.endsWith("/connected_accounts"))) {
      expect([...call.search.keys()].filter((name) => name.startsWith("user_ids"))).toEqual([]);
    }
  });

  it("o detalhe e as ferramentas sao os do projeto de cada uma, e o catalogo em cache e por pessoa", async () => {
    const first = await get<ComposioToolkitDetailDto>("ana", "/toolkits/gmail");
    expect(first.status).toBe(200);
    expect(first.json.tools.map((tool) => tool.name)).toEqual(["list ca_ana"]);
    expect(first.json.guide.status).toBe("generating");

    // O servico so existe no projeto da Ana: a Bia nao o ve, nem o guia dele.
    expect((await get("bia", "/toolkits/gmail")).status).toBe(404);

    calls.length = 0;
    await get("ana", "/toolkits/gmail");
    expect(calls.filter((call) => !call.path.endsWith("/connected_accounts"))).toEqual([]);

    const github = await get<ComposioToolkitDetailDto>("bia", "/toolkits/github");
    expect(github.json.tools.map((tool) => tool.name)).toEqual(["list ca_bia"]);
    expect(calls.every((call) => call.key !== ANA_KEY || call.path.endsWith("/connected_accounts"))).toBe(true);
  });

  it("sem chave, nem o catalogo aparece, e nenhuma outra chave e usada", async () => {
    const list = await get<ComposioConnectionsDto>("caio", "");
    expect(list.json).toEqual({ configured: false, connections: [] });
    for (const response of [
      await get<{ error: string }>("caio", "/toolkits"),
      await get<{ error: string }>("caio", "/toolkits/gmail"),
      await seam.call<{ error: string }>("caio", "POST", "/api/ai/connections", { toolkit: "gmail" }),
      await seam.call<{ error: string }>("caio", "POST", "/api/ai/connections/toolkits/gmail/guide/refresh"),
      await seam.call<{ error: string }>("caio", "DELETE", "/api/ai/connections/ca_ana"),
    ]) {
      expect(response.status).toBe(409);
      expect(response.json.error).toContain("Conexões");
    }
    expect(calls).toEqual([]);
  });

  it("nada da conta de uma sai com a chave da outra ao desconectar", async () => {
    const response = await seam.call("bia", "DELETE", "/api/ai/connections/ca_ana");
    expect(response.status).toBe(404);
    expect(new Set(calls.map((call) => call.key))).toEqual(new Set([BIA_KEY]));
  });

  it("a chave recusada pelo Composio e marcada e a tela volta a pedir a chave", async () => {
    refused.add(BIA_KEY);
    const list = await get<ComposioConnectionsDto>("bia", "");
    expect(list.json).toEqual({ configured: false, connections: [] });
    expect((await vault.list("bia")).find((key) => key.slot === "current")?.status).toBe("rejected");
    expect((await get("bia", "/toolkits")).status).toBe(409);
    expect(logs.join("\n")).not.toContain(BIA_KEY);
  });

  it("o servico sem login pede a chave no app, e ela so chega ao Composio: na caixa de pedidos, cifrada", async () => {
    const start = await seam.call<StartComposioConnectionResult>("ana", "POST", "/api/ai/connections", { toolkit: "exa" });
    expect(start.json).toEqual({
      kind: "key",
      form: { fields: [{ name: "generic_api_key", label: "Chave de API", description: "Your Exa API key", required: true, secret: true, defaultValue: null }], helpUrl: null },
    });

    // O pedido fica parado no Composio, com a linha ainda na caixa: e agora que ela poderia mostrar a chave.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const answer = createAccount;
    createAccount = async () => { await held; return answer(); };
    const agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
    const saving = seam.call<StartComposioConnectionResult>("ana", "POST", "/api/ai/connections", { toolkit: "exa", credentials: { generic_api_key: EXA_KEY } });
    const creation = () => calls.find((call) => call.method === "POST" && call.path.endsWith("/connected_accounts"));
    await vi.waitFor(() => expect(creation()).toBeDefined(), { timeout: 10_000 });
    const [row, ...others] = await agents.database.all(sql`SELECT * FROM composio_requests`);
    release();
    expect(others).toEqual([]);
    expect(JSON.stringify(row)).toContain("connectWithKey");
    expect(JSON.stringify(row)).not.toContain(EXA_KEY);
    expect(JSON.stringify(row)).not.toContain(Buffer.from(EXA_KEY).toString("base64").slice(0, 20));

    const saved = await saving;
    expect(saved.status).toBe(200);
    expect(saved.json).toEqual({ kind: "connected" });
    expect(creation()?.key).toBe(ANA_KEY);
    expect(JSON.parse(creation()?.body ?? "{}")).toMatchObject({
      auth_config: { id: "ac_exa" },
      connection: { user_id: "ana", state: { authScheme: "API_KEY", val: { status: "ACTIVE", generic_api_key: EXA_KEY } } },
    });
    expect(await agents.database.all(sql`SELECT * FROM composio_requests`)).toEqual([]);
    await agents.database.close();
  });

  it("os dados que o Composio recusa viram 422, sem marcar a chave do Composio nem repetir a do servico", async () => {
    createAccount = async () => ({ status: 401, payload: { error: { message: `Invalid key ${EXA_KEY}`, code: 1, status: 401, slug: "x", request_id: "r" } } });
    const response = await seam.call<{ error: string }>("ana", "POST", "/api/ai/connections", { toolkit: "exa", credentials: { generic_api_key: EXA_KEY } });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.json)).not.toContain(EXA_KEY);
    expect(logs.join("\n")).toContain("recusou a conta de exa");
    expect(logs.join("\n")).not.toContain(EXA_KEY);
    expect((await vault.list("ana")).find((each) => each.name === "composio" && each.slot === "current")?.status).toBe("valid");
  });

  it.each([
    ["de outro servico", { userId: "ana", name: sealedCredentialsName("firecrawl") }],
    ["de outra pessoa", { userId: "bia", name: sealedCredentialsName("exa") }],
    ["de uma chave do vault", { userId: "ana", name: "exa" }],
  ])("o texto cifrado %s trocado na caixa nao abre, e nada sai para o Composio", async (_case, sealedFor) => {
    const sealed = sealSecret(loadVaultPublicKey(pair.publicKey), sealedFor, JSON.stringify({ generic_api_key: EXA_KEY }));
    const agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
    const id = await agents.composioRequests.create("ana", {
      op: "connectWithKey",
      toolkit: "exa",
      sealed: { keyVersion: sealed.keyVersion, enc: Buffer.from(sealed.enc).toString("base64"), ciphertext: Buffer.from(sealed.ciphertext).toString("base64") },
    });
    const answer = await vi.waitFor(async () => {
      const found = await agents.composioRequests.response(id);
      expect(found).toBeDefined();
      return found;
    }, { timeout: 10_000 });
    await agents.composioRequests.remove(id);
    await agents.database.close();

    expect(answer?.response).toEqual({ ok: false, reason: "failed" });
    expect(calls.filter((call) => call.method === "POST")).toEqual([]);
    expect(logs.join("\n")).not.toContain(EXA_KEY);
  });

  it("nenhum pedido fica na caixa e nenhum banco guarda chave", async () => {
    await get("ana", "");
    const agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
    const rows = await agents.database.all(sql`SELECT * FROM composio_requests`);
    expect(rows).toEqual([]);
    for (const table of ["agent_runs", "agent_run_events"]) {
      expect(JSON.stringify(await agents.database.all(sql`SELECT * FROM ${sql.raw(table)}`))).not.toMatch(/ck_(ana|bia)_de_mentira/);
    }
    await agents.database.close();
  });
});
