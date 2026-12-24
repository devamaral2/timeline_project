import { type MachineReport, MAX_MACHINES } from "@repo/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MachineError, MachineNotFoundError } from "../../machines/errors/machine.errors";
import { listMachines, removeMachine, reportMachine } from "../../machines/services/machines";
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
  system: "linux",
  appVersion: "0.4.2",
  programs: [{ program: "claude", state: "ready", version: "2.1.88" }],
  ...overrides,
});
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 24, 12, minutes));

describe("o registro de maquinas", () => {
  it("guarda o relato e o devolve ligado, com o ultimo sinal", async () => {
    const machine = await reportMachine(store, "ana", id(1), report(), at(0));

    expect(machine).toEqual({ id: id(1), ...report(), online: true, lastSeenAt: at(0).toISOString() });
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
    await expect(ctx.query("INSERT INTO machines (user_id, id, name, system, app_version, programs, last_seen_at, created_at) VALUES ('a', 'x', 'n', 'beos', '1', '[]', '', '')")).rejects.toThrow();
    await expect(ctx.query("INSERT INTO machines (user_id, id, name, system, app_version, programs, last_seen_at, created_at) VALUES ('a', 'x', 'n', 'linux', '1', '{}', '', '')")).rejects.toThrow();
  });
});
