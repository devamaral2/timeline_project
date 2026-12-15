import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PAGE_EDGE_PX } from "@/components/ui/page-drag";
import { DAY_RUBBER_BAND, dayStripOffset, daySwipeStep } from "./agenda-day-swipe";

vi.mock("@/lib/session/use-session", () => ({
  useSessionState: () => ({ user: null, ready: true }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const { AgendaScreen } = await import("./agenda-screen");

const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
const original = window.matchMedia;

beforeEach(() => {
  // Movimento reduzido: a faixa assenta na hora, sem quadros.
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = original;
  clientWidth.mockReturnValue(400);
});

const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number, y = 10) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
/** Um arrasto do dedo de `from` a `to` na horizontal, comecando em `target`. */
function drag(target: Element, from: number, to: number) {
  pointer(target, "pointerdown", from);
  pointer(target, "pointermove", (from + to) / 2);
  pointer(target, "pointermove", to);
  pointer(target, "pointerup", to);
}
const selectedDay = () => document.querySelector("[data-agenda-day][data-selected]")?.getAttribute("data-agenda-day");
const dayGroup = (dayKey: string) => document.querySelector(`[data-agenda-day="${dayKey}"]`) as HTMLElement;

test("o passo: alem de um quarto da largura ou num arremesso o dia vizinho entra; menos que isso o dia fica", () => {
  expect(daySwipeStep(-101, 0, 400)).toBe(1);
  expect(daySwipeStep(101, 0, 400)).toBe(-1);
  expect(daySwipeStep(-60, 0, 400)).toBe(0);
  expect(daySwipeStep(-20, -0.5, 400)).toBe(1);
  expect(daySwipeStep(20, 0.5, 400)).toBe(-1);
});

test("a faixa acompanha o dedo e, alem do primeiro e do ultimo dia, anda so no elastico", () => {
  expect(dayStripOffset(800, -100, 2400)).toBe(900);
  expect(dayStripOffset(0, 100, 2400)).toBe(-100 * DAY_RUBBER_BAND);
  expect(dayStripOffset(2400, -100, 2400)).toBe(2400 + 100 * DAY_RUBBER_BAND);
});

test("arrastar fora das linhas troca de dia: para a esquerda o seguinte, para a direita o anterior", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  expect(selectedDay()).toBe("2026-09-14");

  drag(dayGroup("2026-09-14"), 500, 300);
  expect(selectedDay()).toBe("2026-09-15");

  drag(dayGroup("2026-09-15"), 300, 500);
  expect(selectedDay()).toBe("2026-09-14");
});

test("o fundo da tela, abaixo da faixa de dias, tambem troca de dia", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  drag(document.body, 500, 300);
  expect(selectedDay()).toBe("2026-09-15");
});

test("o meio de uma linha fica com a linha; na borda da tela a linha nem ve o toque e o dia troca", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  const row = dayGroup("2026-09-14").querySelector("li") as HTMLElement;
  expect(row).not.toBeNull();

  drag(row, 500, 300);
  expect(selectedDay()).toBe("2026-09-14");

  drag(row, PAGE_EDGE_PX - 1, 300);
  expect(selectedDay()).toBe("2026-09-13");
});

test("no ultimo dia da semana o deslizar entra na semana seguinte", () => {
  render(<AgendaScreen todayKey="2026-09-19" />);
  expect(selectedDay()).toBe("2026-09-19");

  drag(dayGroup("2026-09-19"), 500, 300);
  expect(selectedDay()).toBe("2026-09-20");
  expect(dayGroup("2026-09-26")).not.toBeNull();
});

test("um arrasto na vertical nao troca de dia", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  const day = dayGroup("2026-09-14");
  pointer(day, "pointerdown", 500, 10);
  pointer(day, "pointermove", 480, 200);
  pointer(day, "pointermove", 300, 400);
  pointer(day, "pointerup", 300, 400);
  expect(selectedDay()).toBe("2026-09-14");
});

test("o clique que o toque solta atrasado depois do arrasto nao abre nada, e o toque seguinte volta a clicar", () => {
  vi.useFakeTimers();
  try {
    render(<AgendaScreen todayKey="2026-09-14" />);
    const row = dayGroup("2026-09-14").querySelector("li") as HTMLElement;
    const clicks = vi.fn();
    document.addEventListener("click", clicks);

    drag(row, PAGE_EDGE_PX - 1, 300);
    // O clique sintetico do toque chega depois de um tempo, ainda assim e engolido.
    vi.advanceTimersByTime(300);
    fireEvent.click(row);
    expect(clicks).not.toHaveBeenCalled();

    // Um toque novo (sem arrasto) clica normalmente.
    pointer(row, "pointerdown", 200);
    pointer(row, "pointerup", 200);
    fireEvent.click(row);
    expect(clicks).toHaveBeenCalledTimes(1);
    document.removeEventListener("click", clicks);
  } finally {
    vi.useRealTimers();
  }
});

test("um toque sem arrasto na borda da tela chega ao botao embaixo do dedo", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  const button = dayGroup("2026-09-14").querySelector("li button") as HTMLElement;
  expect(button).not.toBeNull();
  // Ouvido no proprio botao (o alvo): um engolir de clique no documento o pararia antes. O ouvinte para o clique ali, para o que
  // o botao abre (uma folha) nao interessar aqui.
  const seen: { defaultPrevented: boolean }[] = [];
  const onButton = (click: { defaultPrevented: boolean; stopPropagation: () => void }) => {
    seen.push({ defaultPrevented: click.defaultPrevented });
    click.stopPropagation();
  };
  button.addEventListener("click", onButton);

  pointer(button, "pointerdown", window.innerWidth - 4);
  pointer(button, "pointerup", window.innerWidth - 4);
  fireEvent.click(button);
  button.removeEventListener("click", onButton);

  expect(seen).toEqual([{ defaultPrevented: false }]);
  expect(selectedDay()).toBe("2026-09-14");
});

test("um segundo dedo no meio do arrasto nao o assume: so o primeiro decide o dia", () => {
  render(<AgendaScreen todayKey="2026-09-14" />);
  const row = dayGroup("2026-09-14").querySelector("li") as HTMLElement;
  const finger = (type: "pointerdown" | "pointermove" | "pointerup", x: number, pointerId: number) => {
    const press = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 });
    Object.defineProperty(press, "pointerId", { value: pointerId });
    fireEvent(row, press);
  };
  finger("pointerdown", PAGE_EDGE_PX - 1, 1);
  finger("pointermove", 100, 1);
  // O segundo dedo toca e solta: nao termina o arrasto do primeiro nem muda a origem dele.
  finger("pointerdown", 300, 2);
  finger("pointerup", 300, 2);
  expect(selectedDay()).toBe("2026-09-14");
  finger("pointermove", 300, 1);
  finger("pointerup", 300, 1);
  expect(selectedDay()).toBe("2026-09-13");
});
