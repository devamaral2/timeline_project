import {
  type MachineModelReport, type MachineModelSpec, type MachineReport, type MachineRequestAction, MACHINE_REQUEST_VALID_SECONDS, MAX_MACHINE_MODELS,
  MAX_MACHINES,
} from "@repo/contracts";
import { localModelDescription } from "@repo/contracts/local-models";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MachineError, MachineNotFoundError } from "../../machines/errors/machine.errors";
import { listMachines, removeMachine, reportMachine, requestMachineModel as request } from "../../machines/services/machines";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqliteMachineStore } from "../machines/sqlite-machine.store";

let ctx: SqliteTestContext;
let store: SqliteMachineStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteMachineStore(ctx.database);
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.stop());

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const report = (overrides: Partial<MachineReport> = {}): MachineReport => ({
  name: "mesa-linux",
  os: "linux",
  appVersion: "0.4.2",
  programs: [{ program: "claude", state: "ready", version: "2.1.88" }],
  models: [],
  handledRequestId: 0,
  ...overrides,
});
const model = (overrides: Partial<MachineModelReport> = {}): MachineModelReport => ({
  id: "bonsai-2-9b", name: "Bonsai 2 9B", company: "PrismML", companyId: "prismml", bytes: 2_600_000_000, fit: "good", state: "available",
  downloadedBytes: null, failure: null, ...overrides,
});
/** O que a API da ao dominio para baixar: um modelo sugerido ou um do Ollama. */
const spec = (modelId = "bonsai-2-9b"): MachineModelSpec => ({
  id: modelId, name: "Bonsai 2 9B", company: "PrismML", companyId: "prismml", bytes: 2_600_000_000, sha256: "a".repeat(64),
  source: { kind: "ollama", name: "bonsai", tag: "9b" },
});
const requestMachineModel = (
  target: SqliteMachineStore, user: string, machine: string, modelId: string, action: MachineRequestAction, now: Date,
  model: MachineModelSpec | null = action === "download" ? spec(modelId) : null,
) => request(target, user, machine, modelId, action, model, now);
/** O que a leitura acrescenta ao relato: 2,6 GB de arquivo pedem um computador de 12 GB. */
const read = (entry: MachineModelReport) => ({ ...entry, description: null, ramGb: 12, request: null });
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 24, 12, minutes));

describe("o registro de maquinas", () => {
  it("guarda o relato e o devolve ligado, com o ultimo sinal", async () => {
    const { machine, requests } = await reportMachine(store, "ana", id(1), report(), at(0));

    const { handledRequestId: _handled, ...told } = report();
    expect(machine).toEqual({ id: id(1), ...told, online: true, lastSeenAt: at(0).toISOString() });
    expect(requests).toEqual([]);
    expect(await listMachines(store, "ana", at(1))).toEqual([{ ...machine, online: true }]);
  });

  it("o relato repetido nao duplica: atualiza a linha, o sinal e o que mudou", async () => {
    await reportMachine(store, "ana", id(1), report(), at(0));
    await reportMachine(store, "ana", id(1), report({ appVersion: "0.5.0", programs: [{ program: "claude", state: "signed_out", version: "2.1.88" }] }), at(2));

    const [only, ...none] = await listMachines(store, "ana", at(2));
    expect(none).toEqual([]);
    expect(only).toMatchObject({ appVersion: "0.5.0", lastSeenAt: at(2).toISOString(), programs: [{ program: "claude", state: "signed_out", version: "2.1.88" }] });
  });

  it("sem sinal pelo tempo definido, aparece desligada, e volta a ligar no relato seguinte", async () => {
    await reportMachine(store, "ana", id(1), report(), at(0));

    expect((await listMachines(store, "ana", at(3)))[0]?.online).toBe(true);
    expect((await listMachines(store, "ana", at(4)))[0]).toMatchObject({ online: false, lastSeenAt: at(0).toISOString() });

    await reportMachine(store, "ana", id(1), report(), at(10));
    expect((await listMachines(store, "ana", at(10)))[0]?.online).toBe(true);
  });

  it("lista a que deu sinal por ultimo primeiro", async () => {
    await reportMachine(store, "ana", id(1), report({ name: "antiga" }), at(0));
    await reportMachine(store, "ana", id(2), report({ name: "nova" }), at(5));

    expect((await listMachines(store, "ana", at(5))).map((machine) => machine.name)).toEqual(["nova", "antiga"]);
  });

  it("cada pessoa ve so as suas, e o mesmo id em duas pessoas sao duas maquinas", async () => {
    await reportMachine(store, "ana", id(1), report({ name: "da-ana" }), at(0));
    await reportMachine(store, "bruno", id(1), report({ name: "do-bruno" }), at(0));

    expect((await listMachines(store, "ana", at(0))).map((machine) => machine.name)).toEqual(["da-ana"]);
    expect((await listMachines(store, "bruno", at(0))).map((machine) => machine.name)).toEqual(["do-bruno"]);
    expect(await listMachines(store, "carla", at(0))).toEqual([]);
  });

  it("so a dona remove, e remover o que nao e dela e o mesmo que remover o que nao existe", async () => {
    await reportMachine(store, "ana", id(1), report(), at(0));

    await expect(removeMachine(store, "bruno", id(1))).rejects.toBeInstanceOf(MachineNotFoundError);
    expect(await listMachines(store, "ana", at(0))).toHaveLength(1);

    await removeMachine(store, "ana", id(1));
    expect(await listMachines(store, "ana", at(0))).toEqual([]);
    await expect(removeMachine(store, "ana", id(1))).rejects.toBeInstanceOf(MachineNotFoundError);
  });

  it("uma maquina removida que volta a relatar reaparece (remover e esquecer, ADR 0090)", async () => {
    await reportMachine(store, "ana", id(1), report(), at(0));
    await removeMachine(store, "ana", id(1));

    await reportMachine(store, "ana", id(1), report(), at(1));

    expect((await listMachines(store, "ana", at(1))).map((machine) => machine.id)).toEqual([id(1)]);
  });

  it("recusa a maquina nova alem do limite, deixa as que ja estao se atualizarem e abre vaga ao remover", async () => {
    for (let n = 1; n <= MAX_MACHINES; n += 1) await reportMachine(store, "ana", id(n), report(), at(0));

    await expect(reportMachine(store, "ana", id(99), report(), at(1))).rejects.toMatchObject({ code: "machine_limit_reached" });
    await expect(reportMachine(store, "ana", id(99), report(), at(1))).rejects.toBeInstanceOf(MachineError);
    await reportMachine(store, "ana", id(3), report({ appVersion: "0.9.0" }), at(1));
    expect(await listMachines(store, "ana", at(1))).toHaveLength(MAX_MACHINES);
    await reportMachine(store, "bruno", id(99), report(), at(1));

    await removeMachine(store, "ana", id(1));
    await reportMachine(store, "ana", id(99), report(), at(2));
    expect(await listMachines(store, "ana", at(2))).toHaveLength(MAX_MACHINES);
  });

  it("dois relatos da mesma maquina ao mesmo tempo deixam uma linha so", async () => {
    await Promise.all([reportMachine(store, "ana", id(1), report(), at(0)), reportMachine(store, "ana", id(1), report({ appVersion: "0.5.0" }), at(1))]);

    expect(await listMachines(store, "ana", at(1))).toHaveLength(1);
  });

  it("o banco recusa um sistema ou um nome fora do contrato, mesmo que o codigo falhe", async () => {
    await expect(ctx.query("INSERT INTO machines (user_id, id, name, os, app_version, programs, last_seen_at, created_at) VALUES ('a', 'x', 'n', 'beos', '1', '[]', '', '')")).rejects.toThrow();
    await expect(ctx.query("INSERT INTO machines (user_id, id, name, os, app_version, programs, last_seen_at, created_at) VALUES ('a', 'x', 'n', 'linux', '1', '{}', '', '')")).rejects.toThrow();
  });
});

const withModels = (...models: MachineModelReport[]) => report({ models });
const pending = async (user: string, machine: string) =>
  (await listMachines(store, user, at(0))).find((entry) => entry.id === machine)?.models.map((entry) => [entry.id, entry.request?.action ?? null, entry.request?.id ?? null]);

describe("os modelos da maquina", () => {
  it("guarda os modelos do relato e os devolve sem pedido nenhum, trocando a lista a cada relato", async () => {
    await reportMachine(store, "ana", id(1), withModels(model(), model({ id: "gemma-4", name: "Gemma 4 E4B", company: "Google", companyId: "google", state: "ready" })), at(0));
    const [only] = await listMachines(store, "ana", at(0));
    expect(only?.models).toEqual([
      { ...read(model()), description: localModelDescription("bonsai-2-9b") },
      read(model({ id: "gemma-4", name: "Gemma 4 E4B", company: "Google", companyId: "google", state: "ready" })),
    ]);

    await reportMachine(store, "ana", id(1), withModels(model({ state: "downloading", downloadedBytes: 1_300_000_000 })), at(1));
    expect((await listMachines(store, "ana", at(1)))[0]?.models).toMatchObject([{ state: "downloading", downloadedBytes: 1_300_000_000, request: null }]);
  });

  it("cada pessoa ve so os modelos das suas maquinas e o mesmo id de maquina e de modelo em duas pessoas nao se mistura", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await reportMachine(store, "bruno", id(1), withModels(model({ state: "ready" })), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(0));

    expect(await pending("ana", id(1))).toEqual([["bonsai-2-9b", "download", 1]]);
    expect(await pending("bruno", id(1))).toEqual([["bonsai-2-9b", null, null]]);
    expect((await reportMachine(store, "bruno", id(1), withModels(model({ state: "ready" })), at(1))).requests).toEqual([]);
    expect((await reportMachine(store, "carla", id(1), withModels(model()), at(1))).requests).toEqual([]);
  });

  it("o pedido de baixar espera o app: o relato o devolve, de novo a cada relato, ate o app confirmar", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    const asked = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));

    expect(asked.models[0]?.request).toEqual({ id: 1, action: "download", requestedAt: at(1).toISOString() });
    const first = await reportMachine(store, "ana", id(1), withModels(model()), at(2));
    expect(first.requests).toEqual([{ id: 1, modelId: "bonsai-2-9b", action: "download", model: spec("bonsai-2-9b") }]);
    expect(first.machine.models[0]?.request).not.toBeNull();
    // O app nao confirmou (a resposta se perdeu, ou ele caiu): o pedido volta.
    expect((await reportMachine(store, "ana", id(1), withModels(model()), at(3))).requests).toEqual([{ id: 1, modelId: "bonsai-2-9b", action: "download", model: spec("bonsai-2-9b") }]);

    const done = await reportMachine(store, "ana", id(1), report({ handledRequestId: 1, models: [model({ state: "downloading", downloadedBytes: 10 })] }), at(4));
    expect(done.requests).toEqual([]);
    expect(done.machine.models[0]).toMatchObject({ state: "downloading", request: null });
    expect(await pending("ana", id(1))).toEqual([["bonsai-2-9b", null, null]]);
  });

  it("pedir de novo o mesmo e idempotente: o mesmo pedido, sem outro numero", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));
    const again = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(2));

    expect(again.models[0]?.request).toEqual({ id: 1, action: "download", requestedAt: at(1).toISOString() });
    expect((await reportMachine(store, "ana", id(1), withModels(model()), at(3))).requests).toHaveLength(1);
  });

  it("baixar e parar em seguida: vale o ultimo, com numero novo, e quem leu so o primeiro nao o apaga", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "stop", at(2));

    // O app leu o baixar (id 1) e o tratou, mas o parar (id 2) ainda nao: o relato confirma so o 1.
    const midway = await reportMachine(store, "ana", id(1), report({ handledRequestId: 1, models: [model({ state: "downloading", downloadedBytes: 5 })] }), at(3));
    expect(midway.requests).toEqual([{ id: 2, modelId: "bonsai-2-9b", action: "stop", model: null }]);

    const done = await reportMachine(store, "ana", id(1), report({ handledRequestId: 2, models: [model()] }), at(4));
    expect(done.requests).toEqual([]);
  });

  it("parar e baixar de novo tambem vale o ultimo, e o relato velho em transito nao resolve um pedido novo", async () => {
    await reportMachine(store, "ana", id(1), withModels(model({ state: "downloading", downloadedBytes: 5 })), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "stop", at(1));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(2));

    // Um relato que saiu antes do pedido (handled 0) ou que so viu o parar (handled 1) chega depois dele: o pedido segue de pe.
    for (const handledRequestId of [0, 1]) {
      const stale = await reportMachine(store, "ana", id(1), report({ handledRequestId, models: [model({ state: "downloading", downloadedBytes: 9 })] }), at(3));
      expect(stale.requests).toEqual([{ id: 2, modelId: "bonsai-2-9b", action: "download", model: spec("bonsai-2-9b") }]);
    }
    expect((await reportMachine(store, "ana", id(1), report({ handledRequestId: 2, models: [model({ state: "downloading", downloadedBytes: 9 })] }), at(4))).requests).toEqual([]);
    // E um relato velho que chega depois nao traz nada de volta.
    expect((await reportMachine(store, "ana", id(1), report({ handledRequestId: 1, models: [model({ state: "downloading", downloadedBytes: 9 })] }), at(5))).requests).toEqual([]);
  });

  it("pedir o que ja esta como se pede nao grava nada: baixar o pronto ou o que baixa, parar o que nao baixa", async () => {
    await reportMachine(store, "ana", id(1), withModels(
      model({ id: "pronto", state: "ready" }), model({ id: "baixando", state: "downloading", downloadedBytes: 1 }), model({ id: "parado" }),
    ), at(0));

    await requestMachineModel(store, "ana", id(1), "pronto", "download", at(1));
    await requestMachineModel(store, "ana", id(1), "pronto", "stop", at(1));
    await requestMachineModel(store, "ana", id(1), "baixando", "download", at(1));
    await requestMachineModel(store, "ana", id(1), "parado", "stop", at(1));

    expect((await reportMachine(store, "ana", id(1), report({ models: [model({ id: "pronto", state: "ready" })] }), at(2))).requests).toEqual([]);
    expect((await ctx.query("SELECT count(*) AS total FROM machine_model_requests")).rows[0]).toEqual({ total: 0 });
  });

  it("baixar o que so a maquina conhece vai sem dizer o arquivo: foi ela que relatou o modelo", async () => {
    await reportMachine(store, "ana", id(1), withModels(model({ id: "so-do-app" })), at(0));

    const asked = await requestMachineModel(store, "ana", id(1), "so-do-app", "download", at(1), null);
    expect(asked.models).toMatchObject([{ id: "so-do-app", request: { id: 1, action: "download" } }]);
    const expected = [{ id: 1, modelId: "so-do-app", action: "download", model: null }];
    expect((await reportMachine(store, "ana", id(1), withModels(model({ id: "so-do-app" })), at(2))).requests).toEqual(expected);
    // Saiu do relato antes de ser lido: o pedido nao inventa um modelo na lista.
    expect((await reportMachine(store, "ana", id(1), withModels(), at(3))).machine.models).toEqual([]);
  });

  it("recusa baixar o que ninguem sabe o que e, parar ou apagar o que a maquina nao tem, e baixar o que nao cabe", async () => {
    await reportMachine(store, "ana", id(1), withModels(model({ id: "grande", fit: "no" })), at(0));

    await expect(requestMachineModel(store, "ana", id(1), "outro", "download", at(1), null)).rejects.toMatchObject({ code: "model_not_on_machine" });
    for (const action of ["stop", "delete"] as const) {
      await expect(requestMachineModel(store, "ana", id(1), "outro", action, at(1))).rejects.toMatchObject({ code: "model_not_on_machine" });
    }
    await expect(requestMachineModel(store, "ana", id(1), "grande", "download", at(1))).rejects.toMatchObject({ code: "model_does_not_fit" });
    await expect(requestMachineModel(store, "ana", id(1), "grande", "download", at(1))).rejects.toBeInstanceOf(MachineError);
    expect(await pending("ana", id(1))).toEqual([["grande", null, null]]);
  });

  it("so a dona pede, e pedir numa maquina de outra pessoa e o mesmo que numa que nao existe", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));

    await expect(requestMachineModel(store, "bruno", id(1), "bonsai-2-9b", "download", at(1))).rejects.toBeInstanceOf(MachineNotFoundError);
    await expect(requestMachineModel(store, "ana", id(2), "bonsai-2-9b", "download", at(1))).rejects.toBeInstanceOf(MachineNotFoundError);
    expect(await pending("ana", id(1))).toEqual([["bonsai-2-9b", null, null]]);
  });

  it("o computador que fica desligado dias nao recebe o pedido velho: vence no prazo, na leitura e no relato, e quem ainda quer pede de novo", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));
    const justInTime = new Date(at(1).getTime() + MACHINE_REQUEST_VALID_SECONDS * 1000);
    const late = new Date(justInTime.getTime() + 1000);

    expect((await listMachines(store, "ana", justInTime))[0]?.models[0]?.request).not.toBeNull();
    expect((await listMachines(store, "ana", late))[0]?.models[0]?.request).toBeNull();
    const back = await reportMachine(store, "ana", id(1), withModels(model()), late);
    expect(back.requests).toEqual([]);
    expect((await ctx.query("SELECT count(*) AS total FROM machine_model_requests")).rows[0]).toEqual({ total: 0 });

    const again = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", late);
    expect(again.models[0]?.request).toMatchObject({ id: 2, action: "download" });
  });

  it("um pedido vencido nao conta como pedido: parar so se o modelo baixa, e baixar de novo grava outro", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));
    const late = new Date(at(1).getTime() + (MACHINE_REQUEST_VALID_SECONDS + 1) * 1000);

    const stopped = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "stop", late);
    expect(stopped.models[0]?.request).toBeNull();
  });

  it("um modelo que a maquina nao conhece aparece na lista assim que se pede, sem dizer se cabe, e o relato leva o que baixar", async () => {
    const ollama = "ollama~qwen3~8b";
    await reportMachine(store, "ana", id(1), withModels(model({ state: "ready" })), at(0));
    const asked = await requestMachineModel(store, "ana", id(1), ollama, "download", at(1));

    expect(asked.models.map((entry) => entry.id)).toEqual(["bonsai-2-9b", ollama]);
    expect(asked.models[1]).toMatchObject({ fit: null, state: "available", ramGb: 12, description: null, request: { id: 1, action: "download" } });
    // O relato seguinte ainda nao o traz (o app nao leu o pedido): ele continua de pe.
    expect((await reportMachine(store, "ana", id(1), withModels(model({ state: "ready" })), at(2))).requests).toEqual([
      { id: 1, modelId: ollama, action: "download", model: spec(ollama) },
    ]);

    const taken = await reportMachine(store, "ana", id(1), report({ handledRequestId: 1, models: [model({ id: ollama, state: "downloading", downloadedBytes: 1 })] }), at(3));
    expect(taken.machine.models).toMatchObject([{ id: ollama, fit: "good", request: null }]);
  });

  it("desistir de um modelo que a maquina ainda nao leu entrega o parar, porque ela pode ter lido o baixar", async () => {
    await reportMachine(store, "ana", id(1), withModels(), at(0));
    await requestMachineModel(store, "ana", id(1), "ollama~qwen3~8b", "download", at(1));
    const stopped = await requestMachineModel(store, "ana", id(1), "ollama~qwen3~8b", "stop", at(2));

    expect(stopped.models).toEqual([]);
    expect((await reportMachine(store, "ana", id(1), withModels(), at(3))).requests).toEqual([{ id: 2, modelId: "ollama~qwen3~8b", action: "stop", model: null }]);
  });

  it("apagar vale no modelo baixado, espera o app como os outros, e baixar de novo desfaz o pedido", async () => {
    const ready = model({ state: "ready" });
    await reportMachine(store, "ana", id(1), withModels(ready), at(0));
    const asked = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "delete", at(1));
    expect(asked.models[0]).toMatchObject({ state: "ready", request: { id: 1, action: "delete" } });
    expect((await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "delete", at(2))).models[0]?.request?.id).toBe(1);

    expect((await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(3))).models[0]?.request).toMatchObject({ id: 2, action: "download" });
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "delete", at(4));
    const busy = await reportMachine(store, "ana", id(1), report({ handledRequestId: 3, models: [model({ state: "ready", failure: "in_use" })] }), at(5));
    expect(busy).toMatchObject({ requests: [], machine: { models: [{ state: "ready", failure: "in_use", request: null }] } });
  });

  it("um modelo novo alem do que cabe no relato e recusado, sem travar os que ja estao", async () => {
    const full = Array.from({ length: MAX_MACHINE_MODELS - 1 }, (_, index) => model({ id: `modelo-${index}` }));
    await reportMachine(store, "ana", id(1), withModels(...full), at(0));
    await requestMachineModel(store, "ana", id(1), "ollama~a~1b", "download", at(1));

    await expect(requestMachineModel(store, "ana", id(1), "ollama~b~1b", "download", at(1))).rejects.toMatchObject({ code: "model_limit_reached" });
    await requestMachineModel(store, "ana", id(1), "modelo-3", "download", at(1));
  });

  it("os numeros crescem por maquina, nao se misturam entre maquinas nem entre pessoas", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await reportMachine(store, "ana", id(2), withModels(model()), at(0));
    await reportMachine(store, "bruno", id(1), withModels(model()), at(0));

    expect((await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1))).models[0]?.request?.id).toBe(1);
    expect((await requestMachineModel(store, "ana", id(2), "bonsai-2-9b", "download", at(1))).models[0]?.request?.id).toBe(1);
    expect((await requestMachineModel(store, "bruno", id(1), "bonsai-2-9b", "download", at(1))).models[0]?.request?.id).toBe(1);
    expect((await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "stop", at(2))).models[0]?.request?.id).toBe(2);
  });

  it("remover a maquina apaga os pedidos, e a que volta a relatar recomeca depois do que o app ja tratou", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(1));
    await removeMachine(store, "ana", id(1));
    expect((await ctx.query("SELECT count(*) AS total FROM machine_model_requests")).rows[0]).toEqual({ total: 0 });

    // O app tratou ate o 7 antes de a pessoa remover o computador: o proximo pedido nao pode nascer com um numero que ele ja confirmou.
    await reportMachine(store, "ana", id(1), report({ handledRequestId: 7, models: [model()] }), at(2));
    expect((await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(3))).models[0]?.request?.id).toBe(8);
  });

  it("um app que confirma mais do que o servidor deu so adianta o contador, nunca apaga pedido futuro", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    await reportMachine(store, "ana", id(1), report({ handledRequestId: 40, models: [model()] }), at(1));
    const asked = await requestMachineModel(store, "ana", id(1), "bonsai-2-9b", "download", at(2));

    expect(asked.models[0]?.request?.id).toBe(41);
    expect((await reportMachine(store, "ana", id(1), report({ handledRequestId: 40, models: [model()] }), at(3))).requests).toEqual([{ id: 41, modelId: "bonsai-2-9b", action: "download", model: spec("bonsai-2-9b") }]);
  });

  it("o banco recusa um estado, um pedido ou um numero fora do contrato", async () => {
    await reportMachine(store, "ana", id(1), withModels(model()), at(0));
    const insert = (requestId: number, action: string, what = "NULL") =>
      ctx.query(`INSERT INTO machine_model_requests (user_id, machine_id, model_id, id, action, model, requested_at) VALUES ('ana', '${id(1)}', 'm', ${requestId}, '${action}', ${what}, '')`);
    await expect(insert(1, "install")).rejects.toThrow();
    // So o de baixar diz o que baixar.
    await expect(insert(1, "stop", "'{}'")).rejects.toThrow();
    await expect(insert(1, "download", "'nao e json'")).rejects.toThrow();
    await expect(insert(0, "stop")).rejects.toThrow();
    await expect(ctx.query("UPDATE machines SET models = '{}'")).rejects.toThrow();
  });
});
