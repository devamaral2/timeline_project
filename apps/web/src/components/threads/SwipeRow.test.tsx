import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { motion } from "@repo/theme";
import { type SwipeActionBase, SWIPE_HOLD_MS, SWIPE_OPEN_PX, SWIPE_THRESHOLD_PX, SwipeRow } from "./SwipeRow";

const DONE: SwipeActionBase = { kind: "done", label: "Feito" };
const RESERVE: SwipeActionBase = { kind: "reserveTask", label: "Reservar" };
const CANCEL: SwipeActionBase = { kind: "cancel", label: "Cancelar" };
const HOLD = [DONE, CANCEL] as const;

/** Um toque: o jsdom não tem o tipo de ponteiro, então o gesto usa o mouse com o nome do ponteiro (o React lê `clientX`). */
const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y = 10) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

const FAR = SWIPE_THRESHOLD_PX + 40;

function setup(props: Partial<Parameters<typeof SwipeRow<SwipeActionBase>>[0]> = {}) {
  const onCommit = vi.fn();
  render(
    <ul>
      <SwipeRow toRight={DONE} toLeft={RESERVE} hold={HOLD} onCommit={onCommit} labelled variant="task" {...props}>
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );
  const link = screen.getByRole("link", { name: "Pagar a fatura" });
  const slider = link.parentElement as HTMLElement;
  const row = slider.closest("li") as HTMLElement;
  return { onCommit, slider, row };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Arrasta até `to` e para ali (sem soltar). */
function dragTo(slider: HTMLElement, to: number) {
  pointer(slider, "pointerdown", 100);
  pointer(slider, "pointermove", 100 + to / 2);
  pointer(slider, "pointermove", 100 + to);
}

test("soltar para a direita além do limite chama a ação da direita, depois do voo e do fechamento", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, FAR);
  expect(screen.getByRole("img", { name: "Feito" })).toBeInTheDocument();
  pointer(slider, "pointerup", 100 + FAR);
  expect(row).toHaveAttribute("data-phase", "fly");
  expect(onCommit).not.toHaveBeenCalled();

  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledWith(DONE);
});

test("para a esquerda vale a ação da esquerda", () => {
  const { onCommit, slider } = setup();

  dragTo(slider, -FAR);
  pointer(slider, "pointerup", 100 - FAR);
  act(() => vi.advanceTimersByTime(2000));

  expect(onCommit).toHaveBeenCalledWith(RESERVE);
});

test("segurar além do limite por 400 ms abre a linha e mostra Feito e Cancelar; soltar não escolhe nada", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, FAR);
  act(() => vi.advanceTimersByTime(SWIPE_HOLD_MS - 50));
  expect(row).toHaveAttribute("data-phase", "drag");
  act(() => vi.advanceTimersByTime(60));
  expect(row).toHaveAttribute("data-phase", "open");
  expect(row.style.getPropertyValue("--swipe-offset")).toBe(`${SWIPE_OPEN_PX}px`);
  expect(screen.getByRole("button", { name: "Feito" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();

  pointer(slider, "pointerup", 100 + FAR);
  act(() => vi.advanceTimersByTime(2000));
  expect(row).toHaveAttribute("data-phase", "open");
  expect(onCommit).not.toHaveBeenCalled();
});

test("mexer o dedo além do limite reinicia a espera; voltar para aquém dela a cancela", () => {
  const { slider, row } = setup();

  dragTo(slider, FAR);
  act(() => vi.advanceTimersByTime(300));
  pointer(slider, "pointermove", 100 + FAR + 30);
  act(() => vi.advanceTimersByTime(300));
  expect(row).toHaveAttribute("data-phase", "drag");
  act(() => vi.advanceTimersByTime(200));
  expect(row).toHaveAttribute("data-phase", "open");

  cleanup();
  const again = setup();
  dragTo(again.slider, FAR);
  pointer(again.slider, "pointermove", 100 + SWIPE_THRESHOLD_PX - 40);
  act(() => vi.advanceTimersByTime(1000));
  expect(again.row).toHaveAttribute("data-phase", "drag");
});

test("tocar numa escolha chama a ação dela", () => {
  const { onCommit, slider } = setup();

  dragTo(slider, FAR);
  act(() => vi.advanceTimersByTime(SWIPE_HOLD_MS + 10));
  pointer(slider, "pointerup", 100 + FAR);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  act(() => vi.advanceTimersByTime(2000));

  expect(onCommit).toHaveBeenCalledWith(CANCEL);
});

test("tocar fora, tocar na linha ou deslizar de volta fecha sem mudar nada", () => {
  const { onCommit, slider, row } = setup();
  const open = () => {
    dragTo(slider, FAR);
    act(() => vi.advanceTimersByTime(SWIPE_HOLD_MS + 10));
    pointer(slider, "pointerup", 100 + FAR);
    expect(row).toHaveAttribute("data-phase", "open");
  };

  open();
  fireEvent.pointerDown(document.body);
  act(() => vi.advanceTimersByTime(1000));
  expect(row).toHaveAttribute("data-phase", "idle");

  open();
  pointer(slider, "pointerdown", 100);
  act(() => vi.advanceTimersByTime(1000));
  expect(row).toHaveAttribute("data-phase", "idle");

  // Dedo ainda na tela: voltar para aquém do limite fecha.
  dragTo(slider, FAR);
  act(() => vi.advanceTimersByTime(SWIPE_HOLD_MS + 10));
  pointer(slider, "pointermove", 100 + 20);
  act(() => vi.advanceTimersByTime(1000));
  expect(row).toHaveAttribute("data-phase", "idle");

  expect(onCommit).not.toHaveBeenCalled();
});

test("uma ação com `returns` faz a linha voltar ao lugar e chama a ação na hora", () => {
  const stays = { ...DONE, returns: true };
  const { onCommit, slider, row } = setup({ toRight: stays, hold: [stays, CANCEL] });

  dragTo(slider, FAR);
  pointer(slider, "pointerup", 100 + FAR);

  expect(onCommit).toHaveBeenCalledWith(stays);
  expect(row).toHaveAttribute("data-phase", "release");
  act(() => vi.advanceTimersByTime(1000));
  expect(row).toHaveAttribute("data-phase", "idle");
});

test("sem ações (somente leitura) a linha não desliza", () => {
  const { onCommit, slider, row } = setup({ toRight: null, toLeft: null, hold: undefined });

  dragTo(slider, FAR);
  pointer(slider, "pointerup", 100 + FAR);
  act(() => vi.advanceTimersByTime(2000));

  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
});

test("sem `hold`, parar além do limite não abre nada", () => {
  const { slider, row } = setup({ hold: undefined });

  dragTo(slider, FAR);
  act(() => vi.advanceTimersByTime(SWIPE_HOLD_MS * 3));

  expect(row).toHaveAttribute("data-phase", "drag");
});

test("soltar o ponteiro fora da linha encerra o gesto: o arraste aceito vale e o toque curto nao deixa a linha presa", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, FAR);
  pointer(document.body, "pointerup", 100 + FAR);
  expect(row).toHaveAttribute("data-phase", "fly");
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledWith(DONE);

  cleanup();
  const again = setup();
  // Antes de o eixo se decidir, o ponteiro sai da linha e solta fora: depois disso, passar o mouse pela linha nao arrasta nada.
  pointer(again.slider, "pointerdown", 100);
  pointer(again.slider, "pointermove", 104);
  pointer(document.body, "pointerup", 130);
  pointer(again.slider, "pointermove", 100 + FAR);
  expect(again.row).toHaveAttribute("data-phase", "idle");
  act(() => vi.advanceTimersByTime(2000));
  expect(again.onCommit).not.toHaveBeenCalled();
});

test("pointercancel fora da linha tambem encerra o gesto", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, FAR);
  pointer(document.body, "pointercancel", 100 + FAR);
  act(() => vi.advanceTimersByTime(2000));

  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
});

test("se a linha sai da tela durante o voo, a ação aceita é entregue na hora e uma vez só", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, FAR);
  pointer(slider, "pointerup", 100 + FAR);
  expect(row).toHaveAttribute("data-phase", "fly");
  expect(onCommit).not.toHaveBeenCalled();

  cleanup();
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith(DONE);
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledTimes(1);
});

test("se a linha sai da tela durante o fechamento da altura, a ação aceita também é entregue", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, -FAR);
  pointer(slider, "pointerup", 100 - FAR);
  act(() => vi.advanceTimersByTime(motion.swipeFly + 1));
  expect(row).toHaveAttribute("data-phase", "collapse");
  expect(onCommit).not.toHaveBeenCalled();

  cleanup();
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledWith(RESERVE);
});

test("com o foco na linha, Alt+Shift e as setas fazem as mesmas ações do gesto", () => {
  const { onCommit } = setup();
  const link = screen.getByRole("link", { name: "Pagar a fatura" });
  link.focus();

  expect(link).toHaveAttribute("aria-keyshortcuts", "Alt+Shift+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowDown");
  expect(link).toHaveAccessibleDescription(/Alt\+Shift\+seta para a direita: Feito\. .*esquerda: Reservar\. .*baixo: escolher entre Feito e Cancelar\./);

  // Sem Alt+Shift nada acontece.
  fireEvent.keyDown(link, { key: "ArrowRight" });
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).not.toHaveBeenCalled();

  fireEvent.keyDown(link, { key: "ArrowRight", altKey: true, shiftKey: true });
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledWith(DONE);
});

test("Alt+Shift+seta para a esquerda faz a ação da esquerda", () => {
  const { onCommit } = setup();

  fireEvent.keyDown(screen.getByRole("link", { name: "Pagar a fatura" }), { key: "ArrowLeft", altKey: true, shiftKey: true });
  act(() => vi.advanceTimersByTime(2000));

  expect(onCommit).toHaveBeenCalledWith(RESERVE);
});

test("Alt+Shift+seta para baixo abre as escolhas com o foco na primeira, e Esc as fecha devolvendo o foco ao link", () => {
  const { onCommit, row } = setup();
  const link = screen.getByRole("link", { name: "Pagar a fatura" });
  link.focus();

  fireEvent.keyDown(link, { key: "ArrowDown", altKey: true, shiftKey: true });
  expect(row).toHaveAttribute("data-phase", "open");
  expect(screen.getByRole("button", { name: "Feito" })).toHaveFocus();

  fireEvent.keyDown(screen.getByRole("button", { name: "Feito" }), { key: "Escape" });
  act(() => vi.advanceTimersByTime(1000));
  expect(row).toHaveAttribute("data-phase", "idle");
  expect(link).toHaveFocus();
  expect(onCommit).not.toHaveBeenCalled();

  fireEvent.keyDown(link, { key: "ArrowDown", altKey: true, shiftKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledWith(CANCEL);
});

test("sem ações, as teclas não fazem nada e a linha não anuncia atalhos", () => {
  const { onCommit } = setup({ toRight: null, toLeft: null, hold: undefined });
  const link = screen.getByRole("link", { name: "Pagar a fatura" });

  fireEvent.keyDown(link, { key: "ArrowRight", altKey: true, shiftKey: true });
  act(() => vi.advanceTimersByTime(2000));

  expect(onCommit).not.toHaveBeenCalled();
  expect(link).not.toHaveAttribute("aria-keyshortcuts");
  expect(link).not.toHaveAttribute("aria-describedby");
});
