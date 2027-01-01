import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OPEN_CANDEIA_POLL_MS, OPEN_CANDEIA_TRIES } from "@/lib/machines/open-candeia";
import { OpenCandeia } from "./OpenCandeia";

const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const from = (userAgent: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
const pass = (times = 1) => act(async () => { await vi.advanceTimersByTimeAsync(OPEN_CANDEIA_POLL_MS * times); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("o link só abre o app, sem levar nada, e a lista é relida até o computador aparecer", async () => {
  from(LINUX);
  const check = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("sem rede")).mockResolvedValue(true);
  render(<OpenCandeia check={check} />);

  const link = screen.getByRole("link", { name: "Abrir o Candeia" });
  expect(link).toHaveAttribute("href", "candeia://open");
  expect(check).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(link);
  expect(screen.getByRole("status")).toHaveTextContent("Esperando o Candeia abrir…");
  await pass(3);

  expect(check).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole("status")).toBeNull();
  await pass(5);
  expect(check).toHaveBeenCalledTimes(3);
});

test("sem resposta diz o que conferir, e outro clique tenta de novo", async () => {
  from(LINUX);
  const check = vi.fn().mockResolvedValue(false);
  render(<OpenCandeia check={check} />);
  fireEvent.click(screen.getByRole("link"));
  await pass(OPEN_CANDEIA_TRIES);

  expect(screen.getByRole("status")).toHaveTextContent("O Candeia não respondeu. Veja se ele está instalado");
  expect(check).toHaveBeenCalledTimes(OPEN_CANDEIA_TRIES);
  fireEvent.click(screen.getByRole("link"));
  expect(screen.getByRole("status")).toHaveTextContent("Esperando o Candeia abrir…");
});

test("sair da tela para de perguntar", async () => {
  from(LINUX);
  const check = vi.fn().mockResolvedValue(false);
  const { unmount } = render(<OpenCandeia check={check} />);
  fireEvent.click(screen.getByRole("link"));
  await pass();
  unmount();
  await pass(5);
  expect(check).toHaveBeenCalledTimes(1);
});

test("no celular não há botão", () => {
  from(ANDROID);
  render(<OpenCandeia check={vi.fn()} />);
  expect(screen.queryByRole("link")).toBeNull();
});
