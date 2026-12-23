import { AgentsStore } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createFreeSchemaModel } from "../../free-model/free-model";
import { enqueueRoleTurn, roleTurnOptions } from "../../general-agent/testing";
import { writeDestination } from "../destinations/write";
import { namedDestination, openTurnHost, type TurnHost } from "../test-host";
import { commandResponse } from "./db-scenario";
import type { FakeCommand } from "./eval-cases";

/**
 * O caminho rapido da escrita com os tipos de artefato da pessoa (ADR 0074): o que e registro de um tipo dela segue o agente
 * de escrita, responda o que responder o modelo barato. Modelo barato e de escrita de mentira; `agents.db` e `app.db` de verdade.
 */
let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  reply = { op: "outro" };
  calls.length = 0;
});

const USER = "u1";

/** O que o modelo barato de mentira responde nas proximas chamadas, e o texto que ele recebeu em cada uma. */
let reply: FakeCommand;
const calls: string[] = [];
const freeSchema: SchemaCompletion = createFreeSchemaModel({
  apiKey: "chave-de-teste",
  fetch: async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body.messages[1].content);
    return commandResponse(body, reply);
  },
});

const BILL = {
  name: "Conta de luz",
  icon: "home",
  hue: 48,
  fields: [
    { key: "vencimento", label: "Vencimento", type: "date" as const, required: true },
    { key: "valor", label: "Valor", type: "number" as const, unit: "R$" },
    { key: "consumo", label: "Consumo", type: "number" as const, unit: "kWh" },
  ],
  layout: [{ type: "figures" as const, main: "valor", side: "consumo" }],
};

/** O tipo com o primeiro registro (novembro), como um turno anterior o deixou no app. */
async function seedType(definition: Record<string, unknown> = BILL, values: Record<string, unknown> = { vencimento: "2026-12-10", valor: 301.2, consumo: 320 }) {
  const custom = host.workspace.custom;
  if (!custom) throw new Error("sem tipos");
  const { type } = await custom.createType({ userId: USER, runId: "seed", idempotencyKey: `seed-${String(definition.name)}`, definition: definition as never, values: values as never, name: "Conta de novembro", origin: "model" });
  return type.id;
}

const DECEMBER = { vencimento: "2027-01-10", valor: 341.95, consumo: 358 };

/** O agente de escrita que grava o registro no tipo. */
async function recordAgent(typeId: string) {
  const model = await createFauxModel();
  model.faux.setResponses([
    model.ai.fauxAssistantMessage([model.ai.fauxToolCall("save_custom_record", { typeId, name: "Conta de dezembro", values: DECEMBER } as never, { id: "c1" })], { stopReason: "toolUse" }),
    model.ai.fauxAssistantMessage("Guardei."),
  ] as never);
  return model;
}

/** O agente de escrita que nao deveria ser chamado: se for, a execucao falha (nada gravado). */
async function silentAgent() {
  const model = await createFauxModel();
  model.faux.setResponses([model.ai.fauxAssistantMessage("nada")] as never);
  return model;
}

async function writeTurn(text: string, model: Awaited<ReturnType<typeof createFauxModel>>, id?: string, freeModel?: ChoiceCompletion) {
  const runId = id ?? (await enqueueRoleTurn(host.store, { userId: USER, text }));
  return host.runTurn(runId, { ...roleTurnOptions(model, freeModel ? { freeModel } : {}), destinations: [writeDestination], resolveDestination: () => "write", freeSchema });
}

/** O que existe no app: os registros dos tipos, as tarefas e as notas. */
async function saved() {
  const rows = async (query: string) => (await host.app.query<{ name: string }>(query)).rows.map((row) => row.name);
  return {
    records: await rows("SELECT name FROM artifacts WHERE type = 'custom' ORDER BY name"),
    tasks: await rows("SELECT name FROM tasks ORDER BY name"),
    notes: await rows("SELECT name FROM artifacts WHERE type = 'text' ORDER BY name"),
  };
}

const ONE_RECORD = { records: ["Conta de dezembro", "Conta de novembro"], tasks: [], notes: [] };
const SENTENCE = "guarda a conta de luz de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027";

describe("registrar num tipo da pessoa", () => {
  test("a frase solta vira um registro do tipo, sem tarefa nem nota, mesmo com o modelo barato dizendo que e uma nota", async () => {
    const typeId = await seedType();
    reply = { op: "anotar", texto: SENTENCE };

    const run = await writeTurn(SENTENCE, await recordAgent(typeId));

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Guardei." });
    expect(await saved()).toEqual(ONE_RECORD);
  });

  test.each([
    ["com os dados", "guarda a de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027"],
    ["so com os numeros", "guarda a de dezembro: 341,95 e 358, vence dia 10"],
  ])("o pedido que depende da conversa (%s) vira o mesmo registro, mesmo com o modelo barato criando uma tarefa", async (_case, text) => {
    const typeId = await seedType();
    const { conversation } = await host.store.conversations.create({ userId: USER, title: "Conversa" });
    const turn = async (turnId: string, message: string) => (await host.store.enqueueTurn(conversation.id, { userId: USER, turnId, payload: { text: message, route: "steps" } })).run.id;
    const first = await turn("t1", "vou te passar as contas de luz");
    await host.runTurn(first, { destinations: [namedDestination("agent", "Pode mandar.")], resolveDestination: () => "agent" });
    calls.length = 0;
    reply = { op: "criar", nome: "Dezembro" };

    const run = await writeTurn(text, await recordAgent(typeId), await turn("t2", text));

    expect(run.result).toEqual({ text: "Guardei." });
    expect(await saved()).toEqual(ONE_RECORD);
  });

  test.each<[string, string, FakeCommand]>([
    ["uma tarefa", "registra a conta de luz de dezembro", { op: "criar", nome: "Conta de luz" }],
    ["uma nota", "anota a conta de luz de dezembro", { op: "anotar", texto: "conta de luz de dezembro" }],
    ["uma serie, com o nome no plural", "registra as contas de luz de segunda", { op: "serie", nome: "Contas de luz", dias: ["segunda"] }],
  ])("o pedido que cita o tipo segue o agente de escrita, mesmo com o modelo barato respondendo %s", async (_case, text, answer) => {
    const typeId = await seedType();
    reply = answer;

    const run = await writeTurn(text, await recordAgent(typeId));

    expect(run.result).toEqual({ text: "Guardei." });
    expect(await saved()).toEqual(ONE_RECORD);
  });
});

describe("a conferencia nao responde", () => {
  const silent = (async () => ({ answer: null, reason: "unavailable" })) as unknown as ChoiceCompletion;

  /** O agente de escrita que, sem os tipos na mao, anotaria o registro como texto. */
  async function noteAgent() {
    const model = await createFauxModel();
    model.faux.setResponses([
      model.ai.fauxAssistantMessage([model.ai.fauxToolCall("apply_changes", { notes: [{ name: "Conta de dezembro", content: SENTENCE }] } as never, { id: "c1" })], { stopReason: "toolUse" }),
      model.ai.fauxAssistantMessage("Anotei."),
    ] as never);
    return model;
  }

  test("o registro num tipo da pessoa nao vira nota nem tarefa: a resposta diz que os tipos nao puderam ser lidos", async () => {
    await seedType();
    const model = await noteAgent();

    const run = await writeTurn(SENTENCE, model, undefined, silent);

    expect(run.status).toBe("succeeded");
    expect((run.result as { text: string }).text).toBe("Não consegui ler os seus tipos agora, então não gravei nada. Tente de novo em instantes.");
    expect(await saved()).toEqual({ records: ["Conta de novembro"], tasks: [], notes: [] });
    expect(model.faux.state.callCount).toBe(0);
  });

  test.each(["anota: ideia de app", "comprar 3 livros"])("o pedido que nao fala de um tipo continua sendo escrito: %s", async (text) => {
    await seedType();

    const run = await writeTurn(text, await noteAgent(), undefined, silent);

    expect(run.result).toEqual({ text: "Anotei." });
    expect((await saved()).notes).toEqual(["Conta de dezembro"]);
  });
});

const CLIMB = {
  name: "Escalada",
  icon: "mountain",
  hue: 28,
  fields: [
    { key: "data", label: "Data", type: "date" as const, required: true },
    { key: "local", label: "Local", type: "text" as const },
    { key: "duracao", label: "Duração", type: "duration" as const },
    { key: "notas", label: "Notas", type: "text" as const },
  ],
  layout: [{ type: "figures" as const, main: "duracao" }],
};

describe("a execucao cai entre gravar o registro e anotar o resultado", () => {
  test.each([
    ["o pedido que o codigo reconhece", SENTENCE, 0],
    ["o pedido que so o modelo barato deixou para o agente", "fechou dezembro da luz", 1],
  ])("%s: a nova tentativa passa pelo caminho rapido e nao nasce tarefa, nota nem um segundo registro", async (_case, text, asked) => {
    host.store = new AgentsStore(host.temp.database, { cancelPollMs: 20, retryDelayMs: () => 0 });
    const typeId = await seedType();
    const model = await recordAgent(typeId);
    // A queda: o registro ja esta no app.db e o resultado da ferramenta nao entra na transcricao (no agents.db).
    const append = host.store.log.append.bind(host.store.log);
    let crashed = false;
    host.store.log.append = (async (...args: Parameters<typeof append>) => {
      const result = args[1].some((entry) => entry.type === "message" && (entry.payload as unknown as { message: { role: string } }).message.role === "toolResult");
      if (!crashed && result) {
        crashed = true;
        throw new Error("queda");
      }
      return append(...args);
    }) as typeof append;
    const runId = await enqueueRoleTurn(host.store, { userId: USER, text });
    const first = await writeTurn(text, model, runId);
    expect(crashed).toBe(true);
    expect(first.status).not.toBe("succeeded");
    expect(await saved()).toEqual(ONE_RECORD);
    // Na nova tentativa o modelo barato ja responderia outra coisa.
    reply = { op: "anotar", texto: text };

    const run = await writeTurn(text, model, runId);

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Guardei." });
    expect(await saved()).toEqual(ONE_RECORD);
    expect(calls).toHaveLength(asked);
  });
});

describe("o que continua no caminho rapido", () => {
  /** Os dois tipos de quem pede: um de nome comum ("escalada") e a conta de luz. */
  async function seedBoth() {
    await seedType();
    await seedType(CLIMB, { data: "2026-12-05", duracao: 90 });
  }

  /** O pedido comum: o modelo barato responde o comando, o de escrita nao e chamado e nenhum registro nasce. */
  async function fast(text: string, answer: FakeCommand) {
    reply = answer;
    const run = await writeTurn(text, await silentAgent());
    expect(run.status).toBe("succeeded");
    expect((run.result as { text: string }).text).toMatch(/^Pronto: /);
    expect(calls).toHaveLength(1);
    // O nome de um tipo nao vai ao modelo barato: o pedido vai sozinho, entre as marcas.
    expect(calls[0]?.replace(text, "")).not.toMatch(/conta de luz|escalada/i);
    return saved();
  }

  test.each<[string, FakeCommand, "tasks" | "notes"]>([
    ["reunião amanhã às 15h", { op: "criar", nome: "Reunião", dia: "amanha", hora: "15:00" }, "tasks"],
    ["anota: ideia de app", { op: "anotar", texto: "ideia de app" }, "notes"],
    ["marca escalada sábado às 9h", { op: "criar", nome: "Escalada", dia: "sabado", hora: "09:00" }, "tasks"],
    ["marca escalada sábado 9h", { op: "criar", nome: "Escalada", dia: "sabado", hora: "09:00" }, "tasks"],
    ["escalada amanhã", { op: "criar", nome: "Escalada", dia: "amanha" }, "tasks"],
  ])("\"%s\" de quem tem tipos vira tarefa ou nota, com uma chamada so", async (text, answer, kind) => {
    await seedBoth();

    const after = await fast(text, answer);

    expect(after[kind]).toHaveLength(1);
    expect(after.records).toEqual(["Conta de novembro", "Conta de novembro"]);
  });

  test("quem nao tem tipos proprios continua no caminho rapido, mesmo com varios valores", async () => {
    const after = await fast(SENTENCE, { op: "criar", nome: "Conta de luz" });

    expect(after.tasks).toEqual(["Conta de luz"]);
  });
});
