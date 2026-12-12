import { afterEach, expect, test, vi } from "vitest";
import { LifecycleSweeper } from "./lifecycle-sweeper";

/** O intervalo da varredura de deploy, so como numero redondo de exemplo. */
const DEPLOY_SWEEP_INTERVAL_MS = 60_000;

afterEach(() => vi.useRealTimers());

const sweepOf = () => vi.fn(async () => ({ interrupted: 0, logsRemoved: 0 }));

test("a primeira varredura espera um intervalo (o relator reenvia antes de a API interromper), depois varre a cada intervalo, ate parar", async () => {
  vi.useFakeTimers();
  const sweep = sweepOf();
  const sweeper = new LifecycleSweeper({ execute: sweep }, { warn: vi.fn(), error: vi.fn() }, DEPLOY_SWEEP_INTERVAL_MS, "Deploy");

  sweeper.start();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS - 1);
  expect(sweep).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(sweep).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS);
  expect(sweep).toHaveBeenCalledTimes(2);

  await sweeper.stop();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS * 3);
  expect(sweep).toHaveBeenCalledTimes(2);
});

test("quem pede `onStart` varre ao subir, sem esperar o intervalo", async () => {
  vi.useFakeTimers();
  const sweep = sweepOf();
  const sweeper = new LifecycleSweeper({ execute: sweep }, { warn: vi.fn(), error: vi.fn() }, 30_000, "Scheduled task", { onStart: true });

  sweeper.start();
  expect(sweep).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(30_000);
  expect(sweep).toHaveBeenCalledTimes(2);
  await sweeper.stop();
});

test("a varredura que falha nao derruba o processo nem para as seguintes", async () => {
  vi.useFakeTimers();
  const warn = vi.fn();
  const sweep = vi.fn().mockRejectedValueOnce(new Error("database is locked")).mockResolvedValue({ interrupted: 0, logsRemoved: 0 });
  const sweeper = new LifecycleSweeper({ execute: sweep }, { warn, error: vi.fn() }, DEPLOY_SWEEP_INTERVAL_MS, "Deploy");

  sweeper.start();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS * 2);

  expect(sweep).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(1);
  await sweeper.stop();
});

test("parar espera a varredura em curso terminar, para o banco nao fechar no meio", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const sweep = vi.fn(() => new Promise<{ interrupted: number; logsRemoved: number }>((resolve) => {
    finish = () => resolve({ interrupted: 0, logsRemoved: 0 });
  }));
  const sweeper = new LifecycleSweeper({ execute: sweep }, { warn: vi.fn(), error: vi.fn() }, DEPLOY_SWEEP_INTERVAL_MS, "Deploy");
  sweeper.start();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS);

  let stopped = false;
  const stopping = sweeper.stop().then(() => { stopped = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(stopped).toBe(false);

  finish();
  await stopping;
  expect(stopped).toBe(true);
});
