import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";

const power = vi.hoisted(() => ({ wakeComputer: vi.fn() }));
vi.mock("@/lib/api/computer-power", () => power);

const { ComputerNotice } = await import("./ComputerNotice");

beforeEach(() => {
  vi.useFakeTimers();
  power.wakeComputer.mockReset();
});

afterEach(() => {
  cleanup();
  setReadOnly(false);
  vi.useRealTimers();
});

const advance = (milliseconds = 0) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
const status = () => screen.getByRole("status");

test("ligando e esperando vaga, com o número de ligados e o máximo", () => {
  const view = render(<ComputerNotice computer={{ state: "waking" }} />);
  expect(status()).toHaveTextContent("O computador está ligando…");

  view.rerender(<ComputerNotice computer={{ state: "waiting", awake: 3, max: 3 }} />);
  expect(status()).toHaveTextContent("Esperando vaga: 3 de 3 computadores ligados. A execução segue sozinha quando um deles dormir.");
  expect(screen.queryByRole("button")).toBeNull();
  expect(power.wakeComputer).not.toHaveBeenCalled();
});

test("não ligou: tentar de novo liga a partir da conversa e para de pedir quando liga", async () => {
  power.wakeComputer.mockRejectedValueOnce(new Error("fora do ar")).mockResolvedValueOnce({ state: "waking" }).mockResolvedValue({ state: "running" });
  render(<ComputerNotice computer={{ state: "start_failed" }} />);
  expect(status()).toHaveTextContent("O computador não ligou, e a resposta seguiu sem ele.");

  await act(async () => screen.getByRole("button", { name: "Tentar de novo" }).click());
  await advance();
  // Sem resposta não diz que ligou: segue pedindo.
  expect(status()).toHaveTextContent("O computador está ligando…");
  await advance(5000);
  await advance(1000);

  expect(power.wakeComputer.mock.calls).toEqual([[true], [true], [false]]);
  expect(status()).toHaveTextContent("O computador ligou.");
  await advance(120_000);
  expect(power.wakeComputer).toHaveBeenCalledTimes(3);
});

test("quem vê pelo link da agenda não tem o que ligar", () => {
  setReadOnly(true);
  render(<ComputerNotice computer={{ state: "start_failed" }} />);
  expect(screen.queryByRole("button")).toBeNull();
});
