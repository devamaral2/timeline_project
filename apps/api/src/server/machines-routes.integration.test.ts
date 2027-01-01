import type { MachineDto, MachinesDto } from "@repo/contracts";
import { MACHINE_OFFLINE_AFTER_SECONDS, MAX_MACHINES } from "@repo/contracts";
import { MACHINE_REQUEST_VALID_SECONDS } from "@repo/contracts";
import { localModelSpec } from "@repo/contracts/local-models";
import { machineDtoSchema, machineReportResultSchema, machineRequestResultSchema, machinesSchema, ollamaSearchSchema, ollamaTagsSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OllamaLibraryError, type OllamaLibraryGateway } from "../infrastructure/ollama/ollama-library.gateway";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/** O registro de computadores (spec #501, ticket #526) pela API de verdade, sobre o `app.db` migrado. */

const FILE = { bytes: 5_225_376_047, sha256: "a3de86cd1c132c822487ededd47a324c50491393e6565cd14bafa40d0b8e686f" };
/** A biblioteca do Ollama de mentira: conhece um modelo, nao serve outro e, no terceiro, nao responde. */
const ollamaLibrary: OllamaLibraryGateway = {
  search: async (query) => (query === "fora" ? Promise.reject(new OllamaLibraryError("ollama_unavailable")) : [{ name: "qwen3", description: `Achado por ${query}`, sizes: ["8b"], capabilities: ["tools"], downloads: 12 }]),
  tags: async (name) => (name === "qwen3" ? [{ tag: "8b", bytes: 5_200_000_000 }] : Promise.reject(new OllamaLibraryError("ollama_model_not_found"))),
  file: async ({ name }) => {
    if (name === "qwen3") return FILE;
    throw new OllamaLibraryError(name === "mlx" ? "ollama_model_not_supported" : name === "fora" ? "ollama_unavailable" : "ollama_model_not_found");
  },
};

let ctx: SqliteTestContext;
let app: ApiTestApp;
/** O relogio da API: cada teste o move para provar "visto ha" e "desligado". */
let now = new Date("2026-12-24T12:00:00.000Z");

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { clock: () => now, ollamaLibrary });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  now = new Date("2026-12-24T12:00:00.000Z");
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

async function call(method: string, path: string, { userId = "ana", body, headers, raw }: { userId?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...(headers ?? as(userId)), ...(body === undefined && raw === undefined ? {} : { "content-type": "application/json" }) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const report = (overrides: Record<string, unknown> = {}) => ({
  name: "mesa-linux",
  os: "linux",
  appVersion: "0.4.2",
  programs: [
    { program: "claude", state: "ready", version: "2.1.88" },
    { program: "opencode", state: "missing", version: null },
  ],
  models: [] as unknown[],
  handledRequestId: 0,
  ...overrides,
});
const model = (overrides: Record<string, unknown> = {}) => ({
  id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prismml", bytes: 2_600_000_000, fit: "good", state: "available",
  downloadedBytes: null, failure: null, ...overrides,
});
const ask = (n: number, modelId: string, action: string, userId = "ana") =>
  call("PUT", `/api/ai/machines/${id(n)}/models/${modelId}/request`, { userId, body: { action } });
const put = (n: number, body: unknown = report(), userId = "ana") => call("PUT", `/api/ai/machines/${id(n)}`, { userId, body });
const list = async (userId = "ana") => (await call("GET", "/api/ai/machines", { userId })).json as MachinesDto;

describe("o relato", () => {
  it("guarda a maquina e a devolve como o contrato diz, ligada e com o ultimo sinal", async () => {
    const reply = await put(1);

    expect(reply.status).toBe(200);
    const { handledRequestId: _handled, ...told } = report();
    expect(machineDtoSchema.parse(reply.json.machine)).toEqual({ id: id(1), ...told, online: true, lastSeenAt: "2026-12-24T12:00:00.000Z" });
    expect(machineReportResultSchema.parse(reply.json).requests).toEqual([]);
    const listed = machinesSchema.parse(await list());
    expect(listed.machines).toEqual([reply.json.machine]);
    // O catalogo vem do mesmo arquivo que o app embute, com ou sem computador (ADR 0093).
    expect(listed.catalog.map((model) => model.id)).toEqual([
      "bonsai-2-9b", "bonsai-2-4b", "gemma-4-e4b", "qwen3-5-9b", "gpt-oss-20b",
      "gemma-3-4b", "gemma-4-e2b", "gemma-4-12b", "qwen3-5-2b", "qwen3-5-4b",
      "qwen3-8b", "qwen2-5-coder-7b", "qwen3-coder-30b", "deepseek-r1-8b", "deepseek-r1-14b",
      "llama-3-2-3b", "llama-3-1-8b", "mistral-7b", "mistral-nemo-12b", "mistral-small-3-2-24b",
      "phi-4-mini", "phi-4-14b", "granite-4-micro", "glm-4-7-flash",
    ]);
  });

  it("repetir o relato nao duplica e leva o sinal adiante", async () => {
    await put(1);
    now = new Date("2026-12-24T12:01:00.000Z");
    await put(1, report({ appVersion: "0.5.0" }));

    const { machines } = await list();
    expect(machines).toHaveLength(1);
    expect(machines[0]).toMatchObject({ appVersion: "0.5.0", lastSeenAt: "2026-12-24T12:01:00.000Z" });
  });

  it("sem sinal pelo tempo definido a lista a mostra desligada, com quando foi vista", async () => {
    await put(1);

    now = new Date(Date.parse("2026-12-24T12:00:00.000Z") + MACHINE_OFFLINE_AFTER_SECONDS * 1000);
    expect((await list()).machines[0]).toMatchObject({ online: true });
    now = new Date(now.getTime() + 1000);
    expect((await list()).machines[0]).toMatchObject({ online: false, lastSeenAt: "2026-12-24T12:00:00.000Z" });
  });

  it("recusa campo a mais, em qualquer nivel, sem repetir o que veio", async () => {
    for (const extra of [{ token: "segredo-do-app-123" }, { email: "ana@exemplo.com" }, { plan: "max" }, { path: "/home/ana/.claude" }, { user: "ana" }]) {
      const reply = await put(1, { ...report(), ...extra });
      expect(reply.status).toBe(400);
      expect(JSON.stringify(reply.json)).not.toMatch(/segredo-do-app|exemplo|home\/ana/);
    }
    const inner = await put(1, report({ programs: [{ program: "claude", state: "ready", version: "2.1.88", account: "ana@exemplo.com" }] }));
    expect(inner.status).toBe(400);
    expect((await list()).machines).toEqual([]);
  });

  it("recusa nome com cara de caminho ou de e-mail, versao com texto e programa que o app nao conhece", async () => {
    for (const bad of [
      report({ name: "/home/ana" }),
      report({ name: "ana@exemplo.com" }),
      report({ name: "C:\\Users\\ana" }),
      report({ appVersion: "/opt/candeia/bin" }),
      report({ programs: [{ program: "claude", state: "ready", version: "2.1.88 (Claude Code)" }] }),
      report({ programs: [{ program: "gemini", state: "ready", version: "1.0.0" }] }),
      report({ programs: [{ program: "codex", state: "missing", version: "1.0.0" }] }),
      report({ os: "Linux 6.8" }),
      report({ name: "x".repeat(5000) }),
      report({ models: [model({ name: "/home/ana/modelo.gguf" })] }),
      report({ models: [model({ path: "/home/ana/modelo.gguf" })] }),
      report({ models: [model({ url: "https://exemplo.com/modelo.gguf" })] }),
      report({ models: [model({ state: "ready", downloadedBytes: 5 })] }),
      report({ models: [model(), model()] }),
      report({ handledRequestId: -1 }),
    ]) {
      expect((await put(1, bad)).status).toBe(400);
    }
    expect((await call("PUT", "/api/ai/machines/nao-e-uuid", { body: report() })).status).toBe(400);
    expect((await call("PUT", `/api/ai/machines/${id(1)}`, { raw: "{" })).status).toBe(400);
    // O formato antigo, sem os modelos, nao se le: o app e a API andam juntos (sem versoes antigas).
    const { models: _models, ...old } = report();
    expect((await put(1, old)).status).toBe(400);
    expect((await list()).machines).toEqual([]);
  });

  it("a pessoa tem um limite de computadores: o novo alem dele e recusado, e o que ja esta segue relatando", async () => {
    for (let n = 1; n <= MAX_MACHINES; n += 1) expect((await put(n)).status).toBe(200);

    const refused = await put(99);
    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: "machine_limit_reached" });
    expect((await put(2, report({ appVersion: "0.9.0" }))).status).toBe(200);
    expect((await put(99, report(), "bruno")).status).toBe(200);
    expect((await list()).machines).toHaveLength(MAX_MACHINES);
  });
});

describe("quem ve e quem remove", () => {
  it("cada pessoa ve so os seus, mesmo com o mesmo id", async () => {
    await put(1, report({ name: "da-ana" }));
    await put(1, report({ name: "do-bruno" }), "bruno");

    expect((await list()).machines.map((machine: MachineDto) => machine.name)).toEqual(["da-ana"]);
    expect((await list("bruno")).machines.map((machine: MachineDto) => machine.name)).toEqual(["do-bruno"]);
    expect((await list("carla")).machines).toEqual([]);
  });

  it("so a dona remove: para outra pessoa e 404, como se nao existisse, e nada muda", async () => {
    await put(1);

    expect((await call("DELETE", `/api/ai/machines/${id(1)}`, { userId: "bruno" })).status).toBe(404);
    expect((await list()).machines).toHaveLength(1);

    expect((await call("DELETE", `/api/ai/machines/${id(1)}`)).status).toBe(204);
    expect((await list()).machines).toEqual([]);
    expect((await call("DELETE", `/api/ai/machines/${id(1)}`)).status).toBe(404);
  });

  it("o computador removido que volta a relatar reaparece na lista", async () => {
    await put(1);
    await call("DELETE", `/api/ai/machines/${id(1)}`);

    await put(1);

    expect((await list()).machines.map((machine: MachineDto) => machine.id)).toEqual([id(1)]);
  });

  it("a chave de acesso, o token por execucao e sem sessao nao chegam", async () => {
    expect((await call("GET", "/api/ai/machines", { headers: {} })).status).toBe(401);
    for (const credential of ["access-key", "run-token"] as const) {
      expect((await call("GET", "/api/ai/machines", { headers: as("ana", { credential }) })).status).toBe(403);
      expect((await call("PUT", `/api/ai/machines/${id(1)}`, { headers: as("ana", { credential }), body: report() })).status).toBe(403);
      expect((await call("DELETE", `/api/ai/machines/${id(1)}`, { headers: as("ana", { credential }) })).status).toBe(403);
      expect((await call("PUT", `/api/ai/machines/${id(1)}/models/bonsai-2-9b/request`, { headers: as("ana", { credential }), body: { action: "download" } })).status).toBe(403);
    }
  });

  it("o banco guarda so o que o contrato nomeia", async () => {
    await put(1);

    const [row] = (await ctx.query<{ programs: string; name: string }>("SELECT name, programs FROM machines WHERE user_id = 'ana'")).rows;
    expect(JSON.parse(row?.programs ?? "[]")).toEqual(report().programs);
    expect(Object.keys((await ctx.query("SELECT * FROM machines")).rows[0] ?? {}).sort()).toEqual(
      ["app_version", "created_at", "id", "last_seen_at", "linked_projects", "models", "name", "os", "programs", "request_seq", "user_id"],
    );
    await ctx.database.execute(sql`SELECT 1`);
  });
});

describe("os modelos do computador e o pedido de longe", () => {
  it("o relato leva os modelos, a leitura os devolve e a resposta do relato traz os pedidos a cumprir", async () => {
    const first = await put(1, report({ models: [model(), model({ id: "gemma-4", name: "Gemma 4 E4B", company: "Google", companyId: "google", state: "ready" })] }));
    expect(first.status).toBe(200);
    expect(machineReportResultSchema.parse(first.json).requests).toEqual([]);
    expect(machinesSchema.parse(await list()).machines[0]?.models.map((entry) => [entry.id, entry.state, entry.request])).toEqual([
      ["bonsai-2-9b", "available", null], ["gemma-4", "ready", null],
    ]);
  });

  it("pedir baixar grava o desejo, o relato seguinte o entrega e a confirmacao o resolve", async () => {
    await put(1, report({ models: [model()] }));

    const asked = await ask(1, "bonsai-2-9b", "download");
    expect(asked.status).toBe(200);
    expect(machineRequestResultSchema.parse(asked.json).machine.models[0]?.request).toEqual({ id: 1, action: "download", requestedAt: "2026-12-24T12:00:00.000Z" });

    const read = await put(1, report({ models: [model()] }));
    expect(read.json.requests).toEqual([{ id: 1, modelId: "bonsai-2-9b", action: "download", model: localModelSpec("bonsai-2-9b") }]);
    const answered = await put(1, report({ handledRequestId: 1, models: [model({ state: "downloading", downloadedBytes: 1000 })] }));
    expect(answered.json.requests).toEqual([]);
    expect((await list()).machines[0]?.models[0]).toMatchObject({ state: "downloading", downloadedBytes: 1000, request: null });
  });

  it("pedir de novo e idempotente, e parar logo depois troca o desejo", async () => {
    await put(1, report({ models: [model()] }));
    const one = await ask(1, "bonsai-2-9b", "download");
    const two = await ask(1, "bonsai-2-9b", "download");
    expect(two.json.machine.models[0].request).toEqual(one.json.machine.models[0].request);

    const stop = await ask(1, "bonsai-2-9b", "stop");
    expect(stop.status).toBe(200);
    expect(stop.json.machine.models[0].request).toMatchObject({ id: 2, action: "stop" });
  });

  it("o modelo do Ollama que o computador nunca viu entra no pedido com o arquivo que a API leu do registro, e aparece na lista", async () => {
    await put(1);

    const asked = await ask(1, "ollama~qwen3~8b", "download");
    expect(asked.status).toBe(200);
    expect((await list()).machines[0]?.models).toEqual([
      expect.objectContaining({ id: "ollama~qwen3~8b", name: "qwen3 8b", companyId: "ollama", bytes: FILE.bytes, fit: null, request: expect.objectContaining({ action: "download" }) }),
    ]);
    const read = machineReportResultSchema.parse((await put(1)).json);
    expect(read.requests).toEqual([
      { id: 1, modelId: "ollama~qwen3~8b", action: "download", model: expect.objectContaining({ ...FILE, source: { kind: "ollama", name: "qwen3", tag: "8b" } }) },
    ]);
  });

  it("diz por que um modelo do Ollama nao baixa, e nao grava nada", async () => {
    await put(1);
    for (const [modelId, status, code] of [
      ["ollama~nao-existe~8b", 404, "ollama_model_not_found"], ["ollama~mlx~8b", 422, "ollama_model_not_supported"], ["ollama~fora~8b", 502, "ollama_unavailable"],
    ] as const) {
      const reply = await ask(1, modelId, "download");
      expect(reply.status, modelId).toBe(status);
      expect(reply.json).toMatchObject({ code });
    }
    expect((await list()).machines[0]?.models).toEqual([]);
  });

  it("pedir apagar entrega o pedido; o que o computador nao tem nao se apaga", async () => {
    await put(1, report({ models: [model({ state: "ready" })] }));

    expect((await ask(1, "bonsai-2-9b", "delete")).status).toBe(200);
    expect((await ask(1, "gemma-4-e4b", "delete")).status).toBe(404);
    expect((await put(1, report({ models: [model({ state: "ready" })] }))).json.requests).toEqual([{ id: 1, modelId: "bonsai-2-9b", action: "delete", model: null }]);
    await put(1, report({ handledRequestId: 1 }));
    expect((await list()).machines[0]?.models).toEqual([]);
  });

  it("recusa o modelo que o computador nao relatou (404) e o que nao cabe (409), com o code que a tela traduz", async () => {
    await put(1, report({ models: [model({ id: "gemma-4-12b", fit: "no" })] }));

    const unknown = await ask(1, "outro", "download");
    expect(unknown.status).toBe(404);
    expect(unknown.json).toMatchObject({ code: "model_not_on_machine" });
    // O que o computador relatou e o servidor nao conhece se baixa: quem sabe onde ele esta e o computador.
    await put(2, report({ models: [model({ id: "so-do-app" })] }));
    expect((await ask(2, "so-do-app", "download")).status).toBe(200);
    const again = await put(2, report({ models: [model({ id: "so-do-app" })] }));
    expect(again.json.requests).toEqual([{ id: 1, modelId: "so-do-app", action: "download", model: null }]);
    const tooBig = await ask(1, "gemma-4-12b", "download");
    expect(tooBig.status).toBe(409);
    expect(tooBig.json).toMatchObject({ code: "model_does_not_fit" });
    expect((await list()).machines[0]?.models[0]?.request).toBeNull();
  });

  it("o corpo e fechado: so baixar, parar ou apagar, nunca um endereco, um arquivo, um caminho ou um id de programa", async () => {
    await put(1, report({ models: [model()] }));
    for (const body of [{ action: "install" }, { action: "delete", path: "/tmp/a" }, {}, { action: "download", url: "https://exemplo.com/a.gguf" }, { action: "download", path: "/tmp/a" }]) {
      expect((await call("PUT", `/api/ai/machines/${id(1)}/models/bonsai-2-9b/request`, { body })).status).toBe(400);
    }
    expect((await call("PUT", `/api/ai/machines/${id(1)}/models/bonsai-2-9b/request`, { raw: "{" })).status).toBe(400);
    expect((await call("PUT", `/api/ai/machines/nao-e-uuid/models/bonsai-2-9b/request`, { body: { action: "download" } })).status).toBe(400);
    expect((await call("PUT", `/api/ai/machines/${id(1)}/models/${encodeURIComponent("../../etc/passwd")}/request`, { body: { action: "download" } })).status).toBe(400);
    expect((await list()).machines[0]?.models[0]?.request).toBeNull();
  });

  it("so a dona pede: para outra pessoa e 404, como se nao existisse, e o pedido dela nao e visto por ninguem", async () => {
    await put(1, report({ models: [model()] }));
    await put(1, report({ models: [model()] }), "bruno");

    expect((await ask(1, "bonsai-2-9b", "download", "carla")).status).toBe(404);
    expect((await ask(1, "bonsai-2-9b", "download", "ana")).status).toBe(200);
    expect((await list("bruno")).machines[0]?.models[0]?.request).toBeNull();
    expect((await put(1, report({ models: [model()] }), "bruno")).json.requests).toEqual([]);
    expect((await put(1, report({ models: [model()] }))).json.requests).toHaveLength(1);
  });

  it("o pedido nao lido vence com o tempo, sem ninguem varrer: nem se mostra, nem se entrega", async () => {
    await put(1, report({ models: [model()] }));
    await ask(1, "bonsai-2-9b", "download");

    now = new Date(Date.parse("2026-12-24T12:00:00.000Z") + (MACHINE_REQUEST_VALID_SECONDS + 1) * 1000);
    expect((await list()).machines[0]?.models[0]?.request).toBeNull();
    expect((await put(1, report({ models: [model()] }))).json.requests).toEqual([]);
  });
});

describe("a busca no Ollama", () => {
  it("devolve o que a biblioteca achou e as versoes com o id do pedido e a memoria recomendada", async () => {
    const found = await call("GET", `/api/ai/ollama-models?q=${encodeURIComponent("  modelo   pequeno ")}`);
    expect(found.status).toBe(200);
    expect(ollamaSearchSchema.parse(found.json).models).toEqual([{ name: "qwen3", description: "Achado por modelo pequeno", sizes: ["8b"], capabilities: ["tools"], downloads: 12 }]);

    const tags = await call("GET", "/api/ai/ollama-models/tags?name=qwen3");
    expect(ollamaTagsSchema.parse(tags.json)).toEqual({ name: "qwen3", tags: [{ tag: "8b", id: "ollama~qwen3~8b", bytes: 5_200_000_000, ramGb: 12 }] });
  });

  it("recusa a busca curta, longa ou o nome invalido, e diz quando o Ollama nao responde", async () => {
    for (const path of ["", "?q=a", `?q=${"x".repeat(61)}`, "/tags", "/tags?name=../etc", "/tags?name=a/b/c"]) {
      expect((await call("GET", `/api/ai/ollama-models${path}`)).status, path).toBe(400);
    }
    const down = await call("GET", "/api/ai/ollama-models?q=fora");
    expect(down).toMatchObject({ status: 502, json: { code: "ollama_unavailable" } });
    expect(await call("GET", "/api/ai/ollama-models/tags?name=outro")).toMatchObject({ status: 404, json: { code: "ollama_model_not_found" } });
  });

  it("so com sessao", async () => {
    for (const credential of ["access-key", "run-token"] as const) {
      expect((await call("GET", "/api/ai/ollama-models?q=qwen", { headers: as("ana", { credential }) })).status).toBe(403);
    }
  });
});
