import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { ScreenControlState } from "./control";
import { type ControlViewer, ScreenControl } from "./control";

/** Quem olha a tela, de mentira: guarda o que o box disse e quantas vezes soltou as teclas. */
function viewer() {
  const seen: ScreenControlState[] = [];
  const released = vi.fn();
  const value: ControlViewer = { notify: (state) => void seen.push(state), releaseInput: released };
  return { ...value, seen, released, last: () => seen.at(-1) };
}

const tokenOf = (state: ScreenControlState | undefined): string => (state?.state === "controlling" ? state.token : "");

let onGrant: Mock<() => Promise<void>>;
let onHandback: Mock<() => Promise<void>>;
let control: ScreenControl;

beforeEach(() => {
  vi.useFakeTimers();
  onGrant = vi.fn(async () => {});
  onHandback = vi.fn(async () => {});
  control = new ScreenControl({ graceMs: 60_000, onGrant, onHandback });
});

afterEach(() => {
  control.close();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
/** A vez do agente: `done` diz se ele ja passou. */
function enter(signal?: AbortSignal) {
  const state = { done: false, failed: false };
  void control.enterAgent(signal).then(
    () => (state.done = true),
    () => (state.failed = true),
  );
  return state;
}

describe("assumir", () => {
  it("sem acao do agente em curso, quem pede passa a controlar na hora, e so ele manda teclado e mouse", async () => {
    const one = viewer();
    const other = viewer();

    control.take(one);
    await settle();

    expect(one.last()?.state).toBe("controlling");
    expect(control.canInput(one)).toBe(true);
    expect(control.canInput(other)).toBe(false);
    expect(onGrant).toHaveBeenCalledTimes(1);
  });

  it("a acao do agente que esta no meio termina antes de o controle passar", async () => {
    const one = viewer();
    await control.enterAgent();

    control.take(one);
    await settle();

    expect(one.last()).toEqual({ state: "waiting" });
    expect(control.canInput(one)).toBe(false);

    control.leaveAgent();
    await settle();

    expect(one.last()?.state).toBe("controlling");
    expect(control.canInput(one)).toBe(true);
  });

  it("enquanto o pedido esta de pe, as acoes novas do agente esperam; devolver as solta", async () => {
    const one = viewer();
    await control.enterAgent();
    control.take(one);
    const next = enter();
    await settle();
    expect(next.done).toBe(false);

    control.leaveAgent();
    await settle();
    expect(next.done).toBe(false);

    control.release(one);
    await settle();
    expect(next.done).toBe(true);
    expect(one.last()).toEqual({ state: "viewing", reason: "released" });
    expect(control.canInput(one)).toBe(false);
    expect(one.released).toHaveBeenCalled();
  });

  it("assumir em outra aba tira o controle da primeira, que volta a so olhar", async () => {
    const first = viewer();
    const second = viewer();
    control.take(first);
    await settle();

    control.take(second);
    await settle();

    expect(first.last()).toEqual({ state: "viewing", reason: "taken" });
    expect(first.released).toHaveBeenCalled();
    expect(control.canInput(first)).toBe(false);
    expect(control.canInput(second)).toBe(true);
    // O agente continua parado: o controle so mudou de aba.
    expect(enter().done).toBe(false);
    expect(onHandback).not.toHaveBeenCalled();
  });

  it("devolver e pedir sem ter o controle nao mexe em quem o tem", async () => {
    const owner = viewer();
    const bystander = viewer();
    control.take(owner);
    await settle();

    control.release(bystander);
    control.disconnected(bystander);
    await vi.advanceTimersByTimeAsync(120_000);

    expect(control.canInput(owner)).toBe(true);
    expect(bystander.last()).toEqual({ state: "viewing" });
  });
});

describe("a devolucao", () => {
  it("avisa o box (as leituras ficaram velhas) antes de soltar o agente, e conta uma volta", async () => {
    let finish: () => void = () => {};
    onHandback.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const one = viewer();
    control.take(one);
    await settle();
    const before = control.epoch;
    const next = enter();

    control.release(one);
    await settle();
    expect(next.done).toBe(false);
    expect(onHandback).toHaveBeenCalledTimes(1);

    finish();
    await settle();
    expect(next.done).toBe(true);
    expect(control.epoch).toBe(before + 1);
  });

  it("um pedido desfeito antes de virar controle nao deixa leitura velha", async () => {
    const one = viewer();
    await control.enterAgent();
    control.take(one);

    control.release(one);
    await settle();

    expect(onHandback).not.toHaveBeenCalled();
    expect(control.epoch).toBe(0);
    expect(enter().done).toBe(false);
    await settle();
  });

  it("cancelar a execucao tira a chamada da espera", async () => {
    const one = viewer();
    control.take(one);
    await settle();
    const stop = new AbortController();
    const waiting = enter(stop.signal);

    stop.abort();
    await settle();

    expect(waiting.failed).toBe(true);
    expect(waiting.done).toBe(false);
  });
});

describe("fechar a pagina sem devolver", () => {
  it("o controle volta ao agente depois do tempo de tolerancia, nao antes", async () => {
    const one = viewer();
    control.take(one);
    await settle();
    const next = enter();

    control.disconnected(one);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(next.done).toBe(false);
    expect(control.canInput(one)).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(next.done).toBe(true);
    expect(onHandback).toHaveBeenCalledTimes(1);
  });

  it("a mesma pagina que reconecta a tempo, com o passe, retoma o controle", async () => {
    const one = viewer();
    control.take(one);
    await settle();
    const token = tokenOf(one.last());
    control.disconnected(one);
    await vi.advanceTimersByTimeAsync(30_000);

    const again = viewer();
    control.resume(again, token);
    await vi.advanceTimersByTimeAsync(120_000);

    expect(again.last()?.state).toBe("controlling");
    expect(control.canInput(again)).toBe(true);
    expect(onHandback).not.toHaveBeenCalled();
  });

  it("o passe de quem perdeu o controle para outra aba nao o toma de volta", async () => {
    const first = viewer();
    control.take(first);
    await settle();
    const old = tokenOf(first.last());
    control.disconnected(first);
    const second = viewer();
    control.take(second);
    await settle();

    const back = viewer();
    control.resume(back, old);

    expect(back.last()).toEqual({ state: "viewing", reason: "taken" });
    expect(control.canInput(second)).toBe(true);
  });

  it("depois de vencido o tempo o passe nao vale mais", async () => {
    const one = viewer();
    control.take(one);
    await settle();
    const token = tokenOf(one.last());
    control.disconnected(one);
    await vi.advanceTimersByTimeAsync(61_000);

    const late = viewer();
    control.resume(late, token);

    expect(late.last()).toEqual({ state: "viewing", reason: "expired" });
    expect(control.canInput(late)).toBe(false);
  });
});
