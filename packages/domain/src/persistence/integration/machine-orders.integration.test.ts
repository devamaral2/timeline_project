import { MACHINE_ORDER_VALID_SECONDS, type MachineReport } from "@repo/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MachineNotFoundError, MachineTurnError } from "../../machines/errors/machine.errors";
import { machineForTurn, orderPurgeBefore, orderValidFrom, orderView } from "../../machines/services/machine-orders";
import { removeMachine, reportMachine } from "../../machines/services/machines";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqliteMachineOrderStore } from "../machines/sqlite-machine-order.store";
import { SqliteMachineStore } from "../machines/sqlite-machine.store";

let ctx: SqliteTestContext;
let machines: SqliteMachineStore;
let orders: SqliteMachineOrderStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  machines = new SqliteMachineStore(ctx.database);
  orders = new SqliteMachineOrderStore(ctx.database);
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.stop());

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, seconds));
const MODEL = {
  id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520, fit: "good", state: "ready",
  downloadedBytes: null, failure: null,
} as const;
const report = (state: "ready" | "available" = "ready"): MachineReport => ({
  name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], models: [{ ...MODEL, state }], handledRequestId: 0,
});
const turn = (n: number, overrides: Record<string, unknown> = {}) => ({
  machineId: id(1), turnId: id(100 + n), sessionId: id(100 + n), conversationId: id(100 + n), modelId: MODEL.id, projectId: "project-1",
  message: `oi ${n}`, resume: false, requestHash: "a".repeat(64), ...overrides,
});
const validFrom = (now: Date) => orderValidFrom(now);

describe("as ordens ao computador", () => {
  beforeEach(async () => {
    await reportMachine(machines, "ana", id(1), report(), at(0));
    await reportMachine(machines, "bia", id(1), report(), at(0));
  });

  it("grava a ordem de turno e devolve a mesma linha ao repetir o id, sem criar outra", async () => {
    const first = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const again = await orders.enqueueTurn("ana", turn(1), at(2), orderPurgeBefore(at(2)));

    expect(first).toMatchObject({ found: true, created: true, order: { kind: "turn", state: "pending", message: "oi 1", resume: false } });
    expect(again).toMatchObject({ found: true, created: false });
    expect(again.found && first.found && again.order.seq).toBe(first.found && first.order.seq);
    expect(await orders.pending("ana", id(1), validFrom(at(2)))).toHaveLength(1);
  });

  it("o mesmo id de turno de duas pessoas sao duas ordens, e uma nunca ve a outra", async () => {
    await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    await orders.enqueueTurn("bia", turn(1, { message: "outra" }), at(1), orderPurgeBefore(at(1)));

    expect((await orders.pending("ana", id(1), validFrom(at(2)))).map((entry) => entry.message)).toEqual(["oi 1"]);
    expect((await orders.pending("bia", id(1), validFrom(at(2)))).map((entry) => entry.message)).toEqual(["outra"]);
    expect(await orders.findTurn("bia", id(101))).toMatchObject({ message: "outra" });
  });

  it("sem o computador da pessoa nao ha ordem (o de outra pessoa tambem nao)", async () => {
    expect(await orders.enqueueTurn("ana", turn(1, { machineId: id(9) }), at(1), orderPurgeBefore(at(1)))).toEqual({ found: false });
    expect(await orders.enqueueTurn("caio", turn(1), at(1), orderPurgeBefore(at(1)))).toEqual({ found: false });
  });

  it("aceitar e atomico: o primeiro 'sim' vale, repetir repete o 'sim' e a mensagem sai da linha", async () => {
    const queued = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const seq = queued.found ? queued.order.seq : -1;

    expect(await orders.accept("ana", id(1), seq, validFrom(at(5)), at(5))).toEqual({ kind: "accepted" });
    expect(await orders.accept("ana", id(1), seq, validFrom(at(6)), at(6))).toEqual({ kind: "accepted" });
    expect(await orders.findTurn("ana", id(101))).toMatchObject({ state: "accepted", message: null });
    expect(await orders.pending("ana", id(1), validFrom(at(6)))).toEqual([]);
  });

  it("ordem vencida nao e aceita: passa a vencida, uma vez, e nunca roda", async () => {
    const queued = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const seq = queued.found ? queued.order.seq : -1;
    const late = at(1 + MACHINE_ORDER_VALID_SECONDS + 1);

    const refused = await orders.accept("ana", id(1), seq, validFrom(late), late);
    expect(refused).toMatchObject({ kind: "refused", reason: "expired", changed: true });
    expect(await orders.accept("ana", id(1), seq, validFrom(late), late)).toMatchObject({ kind: "refused", reason: "expired", changed: false });
    expect(await orders.findTurn("ana", id(101))).toMatchObject({ state: "expired", message: null });
  });

  it("ordem de outra pessoa ou de outro computador nao se aceita", async () => {
    const queued = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const seq = queued.found ? queued.order.seq : -1;

    expect(await orders.accept("bia", id(1), seq, validFrom(at(2)), at(2))).toMatchObject({ kind: "refused", reason: "unknown" });
    expect(await orders.accept("ana", id(2), seq, validFrom(at(2)), at(2))).toMatchObject({ kind: "refused", reason: "unknown" });
    expect(await orders.findTurn("ana", id(101))).toMatchObject({ state: "pending" });
  });

  it("expire devolve as ordens de turno vencidas para a API fechar o turno de cada uma", async () => {
    await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const late = at(1 + MACHINE_ORDER_VALID_SECONDS + 1);
    await orders.enqueueTurn("ana", turn(2), late, orderPurgeBefore(late));

    const expired = await orders.expire("ana", id(1), validFrom(late), late);
    expect(expired.map((entry) => entry.turnId)).toEqual([id(101)]);
    expect(await orders.expire("ana", id(1), validFrom(late), late)).toEqual([]);
    expect((await orders.pending("ana", id(1), validFrom(late))).map((entry) => entry.turnId)).toEqual([id(102)]);
  });

  it("parar: ordem que espera e cancelada e nao roda; a aceita ganha uma ordem de parar, uma so", async () => {
    const waiting = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const running = await orders.enqueueTurn("ana", turn(2), at(1), orderPurgeBefore(at(1)));
    await orders.accept("ana", id(1), running.found ? running.order.seq : -1, validFrom(at(2)), at(2));

    expect(await orders.stop("ana", id(101), at(3))).toMatchObject({ kind: "cancelled_before_start" });
    expect(await orders.accept("ana", id(1), waiting.found ? waiting.order.seq : -1, validFrom(at(4)), at(4))).toMatchObject({ kind: "refused", reason: "cancelled" });

    const first = await orders.stop("ana", id(102), at(3));
    const second = await orders.stop("ana", id(102), at(4));
    expect(first).toMatchObject({ kind: "stop_queued", order: { kind: "stop", turnId: id(102) } });
    expect(second.kind === "stop_queued" && first.kind === "stop_queued" && second.order.seq).toBe(first.kind === "stop_queued" && first.order.seq);
    expect((await orders.pending("ana", id(1), validFrom(at(4)))).map((entry) => entry.kind)).toEqual(["stop"]);
    expect(await orders.stop("ana", id(199), at(4))).toEqual({ kind: "none" });
    expect(await orders.stop("bia", id(102), at(4))).toEqual({ kind: "none" });
  });

  it("a ordem de parar vencida nao precisa de turno aberto: o turno pode ja ter acabado", async () => {
    const running = await orders.enqueueTurn("ana", turn(2), at(1), orderPurgeBefore(at(1)));
    await orders.accept("ana", id(1), running.found ? running.order.seq : -1, validFrom(at(2)), at(2));
    await orders.stop("ana", id(102), at(3));
    const late = at(3 + MACHINE_ORDER_VALID_SECONDS + 1);

    expect(await orders.expire("ana", id(1), validFrom(late), late)).toEqual([]);
    expect(await orders.pending("ana", id(1), validFrom(late))).toEqual([]);
  });

  it("a ultima ordem de turno de uma conversa diz qual computador a continua", async () => {
    await orders.enqueueTurn("ana", turn(1, { conversationId: id(300) }), at(1), orderPurgeBefore(at(1)));
    await orders.enqueueTurn("ana", turn(2, { conversationId: id(300) }), at(2), orderPurgeBefore(at(2)));
    expect(await orders.latestTurnOf("ana", id(300))).toMatchObject({ turnId: id(102) });
    expect(await orders.latestTurnOf("bia", id(300))).toBeNull();
  });

  it("as linhas com mais de sete dias saem ao entrar uma ordem nova, e remover o computador leva as dele", async () => {
    await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    const later = new Date(at(0).getTime() + 8 * 24 * 60 * 60 * 1000);
    await orders.enqueueTurn("ana", turn(2), later, orderPurgeBefore(later));
    expect(await orders.findTurn("ana", id(101))).toBeNull();
    expect(await orders.findTurn("ana", id(102))).not.toBeNull();

    await removeMachine(machines, "ana", id(1));
    expect(await orders.findTurn("ana", id(102))).toBeNull();
  });

  it("o computador so recebe turno quando existe, esta ligado e tem o modelo pronto", async () => {
    expect((await machineForTurn(machines, "ana", id(1), MODEL.id, at(10))).id).toBe(id(1));
    await expect(machineForTurn(machines, "ana", id(7), MODEL.id, at(10))).rejects.toBeInstanceOf(MachineNotFoundError);
    await expect(machineForTurn(machines, "ana", id(1), "gemma-4-e4b", at(10))).rejects.toMatchObject({ code: "model_not_ready" });
    await expect(machineForTurn(machines, "ana", id(1), MODEL.id, at(60 * 10))).rejects.toMatchObject({ code: "machine_offline" });
    await reportMachine(machines, "ana", id(1), report("available"), at(11));
    await expect(machineForTurn(machines, "ana", id(1), MODEL.id, at(12))).rejects.toBeInstanceOf(MachineTurnError);
  });

  it("a ordem como o app a le", async () => {
    const queued = await orders.enqueueTurn("ana", turn(1), at(1), orderPurgeBefore(at(1)));
    expect(queued.found && orderView(queued.order)).toEqual({
      id: queued.found ? queued.order.seq : 0, kind: "turn", turnId: id(101), sessionId: id(101), modelId: MODEL.id, message: "oi 1",
      projectId: "project-1", resume: false,
    });
  });
});
