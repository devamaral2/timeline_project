import { runAgent } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace, customValuesOf } from "@repo/domain";
import {
  SqliteArtifactRepository, SqliteCustomTypeRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteRecurrenceRepository,
  SqliteTaskCardQuery, SqliteTaskRepository, SqliteTranscriptionRequestPlanner, SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { artifactViewOf } from "@repo/generative-ui/view";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TouchedEntity } from "../domain-capability/run-updates-port";
import { createCustomArtifactCapability } from "./custom-artifact-capability";
import { CUSTOM_TYPE_EXAMPLE } from "./instruction";

/** As ferramentas dos tipos da pessoa (ADR 0074) sobre o `app.db` de verdade, com o exemplo que vai no prompt. */
let ctx: SqliteTestContext;
let workspace: AgentWorkspace;
let types: SqliteCustomTypeRepository;
let artifacts: SqliteArtifactRepository;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  artifacts = new SqliteArtifactRepository(ctx.db);
  types = new SqliteCustomTypeRepository(ctx.db);
  const taskCards = new SqliteTaskCardQuery(ctx.db);
  const recurrences = new SqliteRecurrenceRepository(ctx.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(ctx.db), artifacts, taskCards, recurrences, customTypes: types,
    projects: new SqliteProjectQuery(ctx.db),
    workouts: new SqliteWorkoutCatalog(ctx.db),
    transcriptions: new SqliteTranscriptionRequestPlanner({
      runs: { open: async () => ({ requestId: "unused", created: true }), placed: async () => {}, discard: async () => {} },
      taskCards, artifacts, recurrences,
    }),
    batchWriter: new SqliteEntityBatchWriter(ctx.db),
  });
}, 60_000);
beforeEach(() => ctx.reset());
afterAll(() => ctx?.stop());

const signal = new AbortController().signal;
const example = () => structuredClone(CUSTOM_TYPE_EXAMPLE) as unknown as Record<string, unknown> & { fields: Record<string, unknown>[]; values: Record<string, unknown> };

function call(
  name: string,
  params: Record<string, unknown>,
  { callId = "call-1", userId = "u1", touched, origin = "model", marks }: { callId?: string; userId?: string; touched?: TouchedEntity[]; origin?: "model" | "tool"; marks?: string[] } = {},
) {
  const capability = createCustomArtifactCapability({
    workspace, userId, runId: "run-1",
    updates: { recordTouched: async ({ entities }) => void touched?.push(...entities) },
    origins: { current: async () => origin, markOutsideRead: async () => void marks?.push("tool") },
  });
  const tool = capability?.tools?.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.execute(callId, params, signal) as Promise<{ content: { text?: string }[]; details: Record<string, string> }>;
}
const count = async (table: string, where = "1") => (await ctx.query(`SELECT 1 FROM ${table} WHERE ${where}`)).rowCount;
const records = () => count("artifacts", "type = 'custom'");

describe("criar um tipo", () => {
  it("o exemplo do prompt cria o tipo e o primeiro registro, que abre desenhado", async () => {
    const touched: TouchedEntity[] = [];
    const { details } = await call("create_custom_type", example(), { touched });

    const [type] = await types.listByUserId("u1");
    expect(type).toMatchObject({ id: details.typeId, name: "Escalada", icon: "mountain", hue: 28 });
    const record = await artifacts.findById(details.artifactId ?? "");
    expect(record?.customType?.id).toBe(type?.id);
    expect(customValuesOf(record as NonNullable<typeof record>)).toEqual(CUSTOM_TYPE_EXAMPLE.values);
    expect(touched).toEqual([{ kind: "artifact", id: details.artifactId, artifactType: "custom", operation: "create", linkedTo: [] }]);

    const view = artifactViewOf({ type: "custom", data: record?.data } as never, type);
    expect(view?.hue).toBe(28);
    expect(JSON.stringify(view)).toContain("Heróis da Resistência");
  });

  it("a mesma chamada repetida nao duplica nada", async () => {
    const first = await call("create_custom_type", example());
    const again = await call("create_custom_type", example());
    expect(again.details.typeId).toBe(first.details.typeId);
    expect(again.details.artifactId).toBe(first.details.artifactId);
    expect(await count("artifact_types")).toBe(1);
    expect(await records()).toBe(1);
  });

  it("um valor que nao cabe no tipo desfaz tudo e diz o que corrigir", async () => {
    const wrong = example();
    wrong.values.data = "20/12/2026";
    await expect(call("create_custom_type", wrong)).rejects.toThrow(/AAAA-MM-DD/);
    expect(await count("artifact_types")).toBe(0);
    expect(await records()).toBe(0);
  });

  it("um layout que aponta para um campo que nao existe e recusado com o nome dele", async () => {
    await expect(call("create_custom_type", { ...example(), layout: [{ type: "facts", items: ["parceiro"] }] })).rejects.toThrow(/parceiro/);
  });

  it("um layout que nao desenha nada com os dados recebidos e recusado", async () => {
    const empty = { ...example(), layout: [{ type: "text", field: "notas" }] };
    await expect(call("create_custom_type", empty)).rejects.toThrow(/no block draws/);
    expect(await count("artifact_types")).toBe(0);
  });

  it("o mesmo nome, com outra caixa, aponta o tipo que ja existe", async () => {
    await call("create_custom_type", example());
    await expect(call("create_custom_type", { ...example(), name: "ESCALADA" }, { callId: "call-2" })).rejects.toThrow(/já existe/);
  });
});

describe("registrar num tipo que existe", () => {
  const created = async () => (await call("create_custom_type", example())).details as { typeId: string; artifactId: string };
  const values = { data: "2026-12-22", local: "Pedra Grande", duracao: 90 };

  it("grava o registro com o mesmo tipo, e null vale como nao informado", async () => {
    const { typeId } = await created();
    const { details } = await call("save_custom_record", { typeId, name: "Pedra Grande", values: { ...values, esforco: null } }, { callId: "call-2" });
    const record = await artifacts.findById(details.artifactId ?? "");
    expect(record?.customType?.name).toBe("Escalada");
    expect(customValuesOf(record as NonNullable<typeof record>)).toEqual(values);
  });

  it("o modelo que repete o mesmo registro no mesmo pedido nao o duplica", async () => {
    const { typeId } = await created();
    await call("save_custom_record", { typeId, name: "Pedra Grande", values }, { callId: "call-2" });
    await call("save_custom_record", { typeId, name: "Pedra Grande", values }, { callId: "call-3" });
    expect(await records()).toBe(2);
  });

  it("duas sessoes iguais com nomes diferentes sao dois registros", async () => {
    const { typeId } = await created();
    await call("save_custom_record", { typeId, name: "Sessao 1", values }, { callId: "call-2" });
    const { details } = await call("save_custom_record", { typeId, name: "Sessao 2", values }, { callId: "call-3" });
    expect(details.replayed).toBe(false);
    expect(await records()).toBe(3);
  });

  it("a resposta de um registro que ja existia diz como gravar outro igual de proposito", async () => {
    const { typeId } = await created();
    await call("save_custom_record", { typeId, name: "Pedra Grande", values }, { callId: "call-2" });
    const again = await call("save_custom_record", { typeId, name: "Pedra Grande", values }, { callId: "call-3" });
    expect(again.content[0]?.text).toMatch(/^The record already existed: .* different name/);
    expect(await records()).toBe(2);
  });

  it("a ordem das chaves, tambem dentro de uma lista, nao faz do mesmo registro outro", async () => {
    const { typeId } = await created();
    const vias = [{ nome: "Sinos", grau: "6sup" }];
    await call("save_custom_record", { typeId, name: "Pedra Grande", values: { ...values, vias } }, { callId: "call-2" });
    const reordered = { vias: [{ grau: "6sup", nome: "Sinos" }], duracao: 90, local: "Pedra Grande", data: "2026-12-22" };
    const { details } = await call("save_custom_record", { typeId, name: "Pedra Grande", values: reordered }, { callId: "call-3" });
    expect(details.replayed).toBe(true);
    expect(await records()).toBe(2);
  });

  it("corrige um registro pelo id, sem criar outro", async () => {
    const { artifactId } = await created();
    await call("save_custom_record", { id: artifactId, values }, { callId: "call-2" });
    const record = await artifacts.findById(artifactId);
    expect(customValuesOf(record as NonNullable<typeof record>)).toEqual(values);
    expect(await records()).toBe(1);
  });

  it("alterar um registro sem mudar nada nao sobe a revisao nem a data, mesmo com as chaves em outra ordem", async () => {
    const { artifactId } = await created();
    const before = await artifacts.findById(artifactId);
    const same = Object.fromEntries(Object.entries(example().values).reverse());

    await call("save_custom_record", { id: artifactId, values: same }, { callId: "call-2" });

    const after = await artifacts.findById(artifactId);
    expect(after?.revision).toBe(before?.revision);
    expect(after?.updatedAt).toEqual(before?.updatedAt);
  });

  it("o tipo e o registro de outra pessoa nao aparecem nem aceitam escrita", async () => {
    const { typeId, artifactId } = await created();
    const other = { userId: "u2", callId: "call-2" };
    expect((await call("list_custom_types", {}, other)).content[0]?.text).toContain("no artifact type");
    await expect(call("list_custom_types", { typeId }, other)).rejects.toThrow();
    await expect(call("save_custom_record", { typeId, name: "x", values }, other)).rejects.toThrow();
    await expect(call("save_custom_record", { id: artifactId, values }, other)).rejects.toThrow();
    await expect(call("update_custom_type", { id: typeId, name: "Meu" }, other)).rejects.toThrow();
  });
});

describe("o recibo so repete o que a chamada mandou", () => {
  const textOf = async (name: string, params: Record<string, unknown>) => (await call(name, params, { callId: "call-2" })).content[0]?.text ?? "";

  it("mudar so o matiz ou um registro sem nome nao devolve o nome guardado", async () => {
    const { details } = await call("create_custom_type", example());

    expect(await textOf("update_custom_type", { id: details.typeId, hue: 200 })).toBe(`Type updated: ${details.typeId}`);
    expect(await textOf("save_custom_record", { id: details.artifactId, values: { data: "2026-12-22" } })).toBe(`Record updated: ${details.artifactId}`);
  });

  it("com o nome na chamada, o recibo o repete", async () => {
    const { details } = await call("create_custom_type", example());

    expect(await textOf("update_custom_type", { id: details.typeId, name: "Boulder" })).toBe(`Type updated: ${details.typeId} | Boulder`);
    expect(await textOf("save_custom_record", { id: details.artifactId, name: "Cipo", values: { data: "2026-12-22" } })).toBe(`Record updated: ${details.artifactId} | Cipo`);
  });

  it("a criacao repetida nao devolve os nomes que mudaram depois", async () => {
    const first = await call("create_custom_type", example());
    await call("update_custom_type", { id: first.details.typeId, name: "Guardado no banco" }, { callId: "call-2" });
    await call("save_custom_record", { id: first.details.artifactId, name: "Registro guardado", values: { data: "2026-12-22" } }, { callId: "call-3" });

    const again = await call("create_custom_type", example());

    expect(again.content[0]?.text).not.toContain("guardado");
    expect(again.content[0]?.text).not.toContain("Guardado");
  });
});

describe("alterar um tipo", () => {
  it("o layout novo vale para os registros que ja existem", async () => {
    const { details } = await call("create_custom_type", example());
    await call("update_custom_type", { id: details.typeId, hue: 200, layout: [{ type: "facts", items: ["local"] }] }, { callId: "call-2" });
    const [type] = await types.listByUserId("u1");
    expect(type).toMatchObject({ hue: 200, revision: 2, layout: [{ type: "facts", items: ["local"] }] });
    expect((await artifacts.findById(details.artifactId ?? ""))?.customType?.hue).toBe(200);
  });

  /** Os campos do exemplo com um deles (ou um de dentro das vias) mudado. */
  const changed = (key: string, change: (field: Record<string, unknown>) => Record<string, unknown>) => {
    const apply = (fields: Record<string, unknown>[]): Record<string, unknown>[] =>
      fields.map((field) => (field.key === key ? change(field) : field.fields ? { ...field, fields: apply(field.fields as Record<string, unknown>[]) } : field));
    return apply(example().fields);
  };

  it.each<[string, string, (field: Record<string, unknown>) => Record<string, unknown>]>([
    ["trocar o tipo de um campo", "duracao", (field) => ({ ...field, type: "number" })],
    ["trocar a unidade de um campo de uma lista", "altura", (field) => ({ ...field, unit: "ft" })],
    ["tirar a unidade", "altura", ({ unit: _unit, ...field }) => field],
  ])("%s que ja tem valor e recusado, dizendo para criar um campo novo", async (_case, key, change) => {
    const { details } = await call("create_custom_type", example());
    await expect(call("update_custom_type", { id: details.typeId, fields: changed(key, change) }, { callId: "call-2" })).rejects.toThrow(/Escalada no Cipó.*campo novo, com outra chave/);
    expect((await types.listByUserId("u1"))[0]?.revision).toBe(1);
  });

  it("dar unidade a um campo que nao tinha, ou mudar um sem valor, continua valendo", async () => {
    const { details } = await call("create_custom_type", example());
    const fields = [...changed("esforco", (field) => ({ ...field, unit: "pts" })), { key: "parceiro", label: "Parceiro", type: "text" }];
    await call("update_custom_type", { id: details.typeId, fields }, { callId: "call-2" });
    await call("update_custom_type", { id: details.typeId, fields: fields.map((field) => (field.key === "parceiro" ? { ...field, type: "number" } : field)) }, { callId: "call-3" });
    expect((await types.listByUserId("u1"))[0]?.revision).toBe(3);
  });

  it("tirar um campo que um registro usa e recusado, com o nome do registro", async () => {
    const { details } = await call("create_custom_type", example());
    const fields = example().fields.filter((field) => field.key !== "local");
    await expect(call("update_custom_type", { id: details.typeId, fields, layout: [{ type: "figures", main: "duracao" }] }, { callId: "call-2" })).rejects.toThrow(/Escalada no Cipó/);
    expect((await types.listByUserId("u1"))[0]?.revision).toBe(1);
  });
});

describe("a execucao repetida", () => {
  const LEASE_MS = 1000;

  /**
   * O worker cai depois de a ferramenta gravar em `app.db` e antes de registrar o que tocou; o que assume retoma a transcricao e
   * repete a chamada com o mesmo `toolCallId`.
   */
  async function crashAndResume(name: string, args: Record<string, unknown>) {
    const temp = openTempAgentsDatabase();
    try {
      let clock = Date.UTC(2026, 11, 20, 12, 0, 0);
      const store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: LEASE_MS, retryDelayMs: () => 0 });
      const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
      const claim = async () => {
        const [job] = await store.jobs.claim(["agent"], 1);
        if (!job) throw new Error("no job");
        return { jobId: job.id, fencingToken: job.fencingToken };
      };
      const { faux, model, streamFn, ai } = await createFauxModel();
      const touched: TouchedEntity[] = [];
      let attempts = 0;
      const capability = createCustomArtifactCapability({
        workspace, userId: "u1", runId: run.id,
        origins: { current: async () => "model", markOutsideRead: async () => {} },
        updates: {
          recordTouched: async ({ entities }) => {
            attempts += 1;
            if (attempts === 1) await new Promise(() => undefined);
            touched.push(...entities);
          },
        },
      });
      if (!capability) throw new Error("sem tipos");
      const input = { store, runId: run.id, prompt: "guarda", model, streamFn, capabilities: [capability] };
      faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall(name, args as never, { id: "call-1" })], { stopReason: "toolUse" })]);
      runAgent({ ...input, fence: await claim() }).catch(() => undefined);
      for (let waited = 0; attempts === 0; waited += 5) {
        if (waited > 5000) throw new Error("a ferramenta nao rodou");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      clock += LEASE_MS + 1;
      await store.jobs.recover();
      faux.setResponses([ai.fauxAssistantMessage("Pronto.")]);
      const result = await runAgent({ ...input, fence: await claim() });
      expect(result).toMatchObject({ text: "Pronto.", resumed: true });
      return { touched, attempts };
    } finally {
      temp.cleanup();
    }
  }

  it("criar um tipo: um tipo e um registro, e o que tocou e registrado", async () => {
    const { touched, attempts } = await crashAndResume("create_custom_type", example());

    expect(attempts).toBe(2);
    expect(await count("artifact_types")).toBe(1);
    expect(await records()).toBe(1);
    expect(touched).toMatchObject([{ kind: "artifact", artifactType: "custom", operation: "create" }]);
  });

  it("registrar num tipo: um registro so", async () => {
    const { details } = await call("create_custom_type", example());

    const { touched } = await crashAndResume("save_custom_record", { typeId: details.typeId, name: "Pedra Grande", values: { data: "2026-12-22" } });

    expect(await records()).toBe(2);
    expect(touched).toMatchObject([{ kind: "artifact", artifactType: "custom", operation: "create" }]);
  });
});

describe("a origem dos tipos e registros da pessoa (ADR 0082)", () => {
  const originOf = async (table: "artifact_types" | "artifacts", id: string) =>
    (await ctx.query<{ origin: string }>(`SELECT origin FROM ${table} WHERE id = $1`, [id])).rows[0]?.origin;

  it("o tipo e o primeiro registro nascem com a classe da execucao, e a leitura a devolve", async () => {
    const first = await call("create_custom_type", example(), { origin: "tool" });
    const { typeId, artifactId } = first.details as { typeId: string; artifactId: string };
    expect(await originOf("artifact_types", typeId)).toBe("tool");
    expect(await originOf("artifacts", artifactId)).toBe("tool");

    const listed = await call("list_custom_types", { typeId }, { callId: "call-2", origin: "model" });
    expect(listed.content[0]?.text).toContain('"origin":"tool"');
  });

  it("um registro novo herda a classe da execucao, e a releitura de um `tool` marca a execucao", async () => {
    const created = await call("create_custom_type", example(), { origin: "model" });
    const typeId = created.details.typeId as string;
    const marks: string[] = [];
    const listed = await call("list_custom_types", { typeId }, { callId: "call-2", origin: "model", marks });
    expect(listed.content[0]?.text).toContain('"origin":"model"');
    expect(marks).toEqual([]);

    const saved = await call("save_custom_record", { typeId, name: "Pedra Grande", values: { data: "2026-12-22" } }, { callId: "call-3", origin: "tool" });
    expect(await originOf("artifacts", saved.details.artifactId as string)).toBe("tool");
    await call("list_custom_types", { typeId }, { callId: "call-4", origin: "model", marks });
    expect(marks).toEqual(["tool"]);
  });

  it("editar por agente nunca melhora a classe: o tipo e o registro continuam `tool`", async () => {
    const first = await call("create_custom_type", example(), { origin: "tool" });
    const { typeId, artifactId } = first.details as { typeId: string; artifactId: string };
    await call("update_custom_type", { id: typeId, hue: 200 }, { callId: "call-2", origin: "model" });
    expect(await originOf("artifact_types", typeId)).toBe("tool");
    await call("save_custom_record", { id: artifactId, values: { data: "2026-12-22" } }, { callId: "call-3", origin: "model" });
    expect(await originOf("artifacts", artifactId)).toBe("tool");

    const created = await call("create_custom_type", { ...example(), name: "Conta" }, { callId: "call-4", origin: "model" });
    await call("update_custom_type", { id: created.details.typeId, hue: 150 }, { callId: "call-5", origin: "tool" });
    expect(await originOf("artifact_types", created.details.typeId as string)).toBe("tool");
  });
});
