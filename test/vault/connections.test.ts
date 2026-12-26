import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ComposioConnectionsDto, ComposioToolkitDetailDto, ComposioToolkitDto } from "@repo/contracts";
import { createFauxModel } from "@repo/agents/testing";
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
const pair = generateVaultKeyPair(1);

/** O projeto do Composio de cada chave: as contas e o catalogo dele. */
const PROJECTS: Record<string, { account: string; toolkits: string[] }> = {
  [ANA_KEY]: { account: "ca_ana", toolkits: ["gmail", "notion"] },
  [BIA_KEY]: { account: "ca_bia", toolkits: ["github"] },
  [OLD_KEY]: { account: "ca_antiga", toolkits: ["slack"] },
};

let server: Server;
let seam: ApiWorkerSeam;
let vault: SqliteVaultKeyStore;
const calls: { key: string; path: string; search: URLSearchParams }[] = [];
const refused = new Set<string>();
const logs: string[] = [];

const meta = (slug: string) => ({ logo: "", description: `Serviço ${slug}`, categories: [], tools_count: 1, triggers_count: 0, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", available_versions: [] });
const toolkit = (slug: string) => ({
  name: slug.toUpperCase(),
  slug,
  meta: meta(slug),
  is_local_toolkit: false,
  auth_schemes: ["OAUTH2"],
  composio_managed_auth_schemes: ["OAUTH2"],
  no_auth: false,
  auth_config_details: [],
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
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const key = String(request.headers["x-api-key"]);
    calls.push({ key, path: url.pathname, search: url.searchParams });
    request.resume();
    const send = (status: number, payload: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" });
      response.end(JSON.stringify(payload));
    };
    const project = PROJECTS[key];
    if (!project || refused.has(key)) return send(401, { error: { message: `Invalid API key: ${key}`, code: 10401, status: 401, slug: "x", request_id: "r" } });
    const page = (items: unknown[]) => ({ items, next_cursor: null, total_pages: 1, total_items: items.length, current_page: 1 });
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
    expect(anaCatalog.json.map((each) => each.slug)).toEqual(["gmail", "notion"]);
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

  it("nenhum pedido fica na caixa e nenhum banco guarda chave", async () => {
    await get("ana", "");
    const agents = new (await import("@repo/agents/store")).AgentsStore((await import("@repo/agents/store")).openUpToDateAgentsDatabase(seam.agentsPath));
    const rows = await agents.database.all(sql`SELECT * FROM composio_requests`);
    expect(rows).toEqual([]);
    for (const table of ["agent_runs", "agent_run_events"]) {
      expect(JSON.stringify(await agents.database.all(sql`SELECT * FROM ${sql.raw(table)}`))).not.toMatch(/ck_(ana|bia)_de_mentira/);
    }
    await agents.database.close();
  });
});
