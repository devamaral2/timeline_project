import { afterEach, expect, test, vi } from "vitest";
import { DEPLOY_SWEEP_INTERVAL_MS } from "../../api-core/deploy/deploy-lifecycle";
import { DeploySweeper } from "./deploy-sweeper";

afterEach(() => vi.useRealTimers());

const sweepOf = () => vi.fn(async () => ({ interrupted: 0, logsRemoved: 0 }));

test("varre ao subir e a cada intervalo, ate parar", async () => {
  vi.useFakeTimers();
  const sweep = sweepOf();
  const sweeper = new DeploySweeper({ execute: sweep }, { warn: vi.fn(), error: vi.fn() });

  sweeper.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(sweep).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS);
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS);
  expect(sweep).toHaveBeenCalledTimes(3);

  await sweeper.stop();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS * 3);
  expect(sweep).toHaveBeenCalledTimes(3);
});

test("a varredura que falha nao derruba o processo nem para as seguintes", async () => {
  vi.useFakeTimers();
  const warn = vi.fn();
  const sweep = vi.fn().mockRejectedValueOnce(new Error("database is locked")).mockResolvedValue({ interrupted: 0, logsRemoved: 0 });
  const sweeper = new DeploySweeper({ execute: sweep }, { warn, error: vi.fn() });

  sweeper.start();
  await vi.advanceTimersByTimeAsync(DEPLOY_SWEEP_INTERVAL_MS);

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
  const sweeper = new DeploySweeper({ execute: sweep }, { warn: vi.fn(), error: vi.fn() });
  sweeper.start();
  await vi.advanceTimersByTimeAsync(0);

  let stopped = false;
  const stopping = sweeper.stop().then(() => { stopped = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(stopped).toBe(false);

  finish();
  await stopping;
  expect(stopped).toBe(true);
});
