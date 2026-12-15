import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SWIPE_MAGNET_PX, SWIPE_SECOND_STOP_PX, SWIPE_STOP_PX, type SwipeActionBase, SwipeRow, swipeTrack } from "./SwipeRow";

const DONE: SwipeActionBase = { kind: "done", label: "Feito" };
const RESERVE: SwipeActionBase = { kind: "reserveTask", label: "Reservar" };
const CANCEL: SwipeActionBase = { kind: "cancel", label: "Cancelar" };

/** Um toque: o jsdom não tem o tipo de ponteiro, então o gesto usa o mouse com o nome do ponteiro (o React lê `clientX`). */
const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y = 10) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

function setup(props: Partial<Parameters<typeof SwipeRow<SwipeActionBase>>[0]> = {}) {
  const onCommit = vi.fn();
  const onChange = vi.fn();
  const onLeave = vi.fn();
  render(
    <ul>
      <SwipeRow toRight={DONE} toRightSecond={CANCEL} toLeft={RESERVE} onCommit={onCommit} onChange={onChange} onLeave={onLeave} variant="task" {...props}>
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );
  const link = screen.getByRole("link", { name: "Pagar a fatura" });
  const slider = link.parentElement as HTMLElement;
  const row = slider.closest("li") as HTMLElement;
  return { onCommit, onChange, onLeave, slider, row, link };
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

const offsetOf = (row: HTMLElement) => row.style.getPropertyValue("--swipe-offset");

describe("o trilho", () => {
  test("acompanha o dedo de ponta a ponta longe das paradas", () => {
    expect(swipeTrack(40, 2)).toEqual({ offset: 40, stage: 0 });
    expect(swipeTrack(-40, 1)).toEqual({ offset: -40, stage: 0 });
    expect(swipeTrack(130, 2)).toEqual({ offset: 130, stage: 1 });
  });

  test("a menos de 16 px de uma parada a linha encaixa nela", () => {
    expect(swipeTrack(SWIPE_STOP_PX - SWIPE_MAGNET_PX + 1, 1)).toEqual({ offset: SWIPE_STOP_PX, stage: 1 });
    expect(swipeTrack(SWIPE_STOP_PX + SWIPE_MAGNET_PX - 1, 2)).toEqual({ offset: SWIPE_STOP_PX, stage: 1 });
    expect(swipeTrack(SWIPE_SECOND_STOP_PX - 10, 2)).toEqual({ offset: SWIPE_SECOND_STOP_PX, stage: 2 });
    expect(swipeTrack(-(SWIPE_STOP_PX - 10), 1)).toEqual({ offset: -SWIPE_STOP_PX, stage: 1 });
    expect(swipeTrack(SWIPE_STOP_PX - SWIPE_MAGNET_PX, 1).stage).toBe(0);
  });

  test("a segunda parada só existe do lado que tem duas ações", () => {
    expect(swipeTrack(SWIPE_SECOND_STOP_PX, 1).stage).toBe(1);
    expect(swipeTrack(SWIPE_SECOND_STOP_PX, 2).stage).toBe(2);
  });

  test("14 px além da última parada, a linha anda só 0,28 do que o dedo andar", () => {
    const soft = SWIPE_STOP_PX + 14;
    expect(swipeTrack(soft + 100, 1).offset).toBeCloseTo(soft + 28);
    const far = SWIPE_SECOND_STOP_PX + 14;
    expect(swipeTrack(far + 50, 2).offset).toBeCloseTo(far + 14);
  });

  test("do lado sem ação cede até 28 px e não arma nada", () => {
    expect(swipeTrack(50, 0)).toEqual({ offset: 11, stage: 0 });
    expect(swipeTrack(-400, 0)).toEqual({ offset: -28, stage: 0 });
  });
});

test("soltar na primeira parada da direita vale a primeira ação: grava ao soltar, muda no fechar de gaveta e sai no fim", () => {
  const { onCommit, onChange, onLeave, slider, row } = setup();

  dragTo(slider, SWIPE_STOP_PX + 6);
  expect(row).toHaveAttribute("data-stage", "1");
  expect(offsetOf(row)).toBe(`${SWIPE_STOP_PX}px`);
  expect(screen.getByRole("img", { name: "Feito" })).toHaveAttribute("data-armed", "true");
  expect(screen.getByRole("img", { name: "Cancelar" })).toHaveAttribute("data-armed", "false");

  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX + 6);
  expect(row).toHaveAttribute("data-phase", "confirm");
  expect(onCommit).toHaveBeenCalledWith(DONE);
  expect(onChange).not.toHaveBeenCalled();

  // O fechar de gaveta: a linha volta ao lugar, ja no estado novo.
  act(() => vi.advanceTimersByTime(60));
  expect(row).toHaveAttribute("data-phase", "close");
  expect(row).toHaveAttribute("data-leaving", "done");
  expect(offsetOf(row)).toBe("0px");
  expect(onChange).toHaveBeenCalledWith(DONE);
  expect(onLeave).not.toHaveBeenCalled();

  act(() => vi.advanceTimersByTime(100));
  expect(row).toHaveAttribute("data-phase", "rest");
  act(() => vi.advanceTimersByTime(120));
  expect(row).toHaveAttribute("data-phase", "collapse");
  act(() => vi.advanceTimersByTime(2000));
  expect(onLeave).toHaveBeenCalledWith(DONE);
  expect(onCommit).toHaveBeenCalledTimes(1);
});

test("a segunda parada vence a primeira: soltar nela vale a segunda ação", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, SWIPE_SECOND_STOP_PX + 4);
  expect(row).toHaveAttribute("data-stage", "2");
  expect(screen.getByRole("img", { name: "Cancelar" })).toHaveAttribute("data-armed", "true");
  expect(screen.getByRole("img", { name: "Feito" })).toHaveAttribute("data-armed", "false");
  pointer(slider, "pointerup", 100 + SWIPE_SECOND_STOP_PX + 4);

  expect(onCommit).toHaveBeenCalledWith(CANCEL);
  expect(offsetOf(row)).toBe(`${SWIPE_SECOND_STOP_PX}px`);
});

test("sem segunda ação, ir longe continua valendo a primeira", () => {
  const { onCommit, slider } = setup({ toRightSecond: null });

  dragTo(slider, SWIPE_SECOND_STOP_PX + 40);
  pointer(slider, "pointerup", 100 + SWIPE_SECOND_STOP_PX + 40);

  expect(onCommit).toHaveBeenCalledWith(DONE);
});

test("para a esquerda vale a ação da esquerda, e só há uma parada", () => {
  const { onCommit, slider, row } = setup();

  dragTo(slider, -(SWIPE_SECOND_STOP_PX + 20));
  expect(row).toHaveAttribute("data-side", "left");
  expect(row).toHaveAttribute("data-stage", "1");
  pointer(slider, "pointerup", 100 - (SWIPE_SECOND_STOP_PX + 20));

  expect(onCommit).toHaveBeenCalledWith(RESERVE);
});

test("soltar antes da primeira parada devolve a linha ao lugar sem chamar nada", () => {
  const { onCommit, onChange, onLeave, slider, row } = setup();

  dragTo(slider, SWIPE_STOP_PX - SWIPE_MAGNET_PX - 4);
  expect(row).toHaveAttribute("data-stage", "0");
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX - SWIPE_MAGNET_PX - 4);

  expect(row).toHaveAttribute("data-phase", "release");
  expect(offsetOf(row)).toBe("0px");
  act(() => vi.advanceTimersByTime(2000));
  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expect(onLeave).not.toHaveBeenCalled();
});

test("uma ação com `returns` para no fechar de gaveta: a linha fica, sem a marca de saída", () => {
  const stays = { ...DONE, returns: true };
  const { onCommit, onChange, onLeave, slider, row } = setup({ toRight: stays });

  dragTo(slider, SWIPE_STOP_PX);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX);
  expect(onCommit).toHaveBeenCalledWith(stays);

  act(() => vi.advanceTimersByTime(60));
  expect(row).toHaveAttribute("data-phase", "close");
  expect(row).not.toHaveAttribute("data-leaving");
  expect(onChange).toHaveBeenCalledWith(stays);

  act(() => vi.advanceTimersByTime(2000));
  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onLeave).toHaveBeenCalledWith(stays);
});

test("atrás da linha ficam as paradas escolhidas, mesmo que a tela já passe as do estado novo", () => {
  const onCommit = vi.fn();
  const { rerender } = render(
    <ul>
      <SwipeRow toRight={DONE} toRightSecond={CANCEL} toLeft={RESERVE} onCommit={onCommit}>
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );
  const slider = screen.getByRole("link", { name: "Pagar a fatura" }).parentElement as HTMLElement;
  dragTo(slider, SWIPE_STOP_PX);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX);

  rerender(
    <ul>
      <SwipeRow toRight={{ kind: "reopen", label: "Em aberto" }} toLeft={null} onCommit={onCommit}>
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );

  expect(screen.getByRole("img", { name: "Feito" })).toBeInTheDocument();
  expect(screen.queryByRole("img", { name: "Em aberto" })).not.toBeInTheDocument();
});

test("durante a confirmação a linha não aceita outro gesto", () => {
  const { onCommit, slider } = setup();

  dragTo(slider, SWIPE_STOP_PX);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX);
  dragTo(slider, -SWIPE_STOP_PX);
  pointer(slider, "pointerup", 100 - SWIPE_STOP_PX);

  expect(onCommit).toHaveBeenCalledTimes(1);
});

test("do lado sem ação a linha só cede um pouco e volta", () => {
  const { onCommit, slider, row } = setup({ toLeft: null });

  dragTo(slider, -200);
  expect(offsetOf(row)).toBe("-28px");
  expect(row).toHaveAttribute("data-stage", "0");
  pointer(slider, "pointerup", 100 - 200);

  expect(onCommit).not.toHaveBeenCalled();
});

test("sem ações (somente leitura) a linha não desliza", () => {
  const { onCommit, slider, row } = setup({ toRight: null, toRightSecond: null, toLeft: null });

  dragTo(slider, SWIPE_SECOND_STOP_PX);
  pointer(slider, "pointerup", 100 + SWIPE_SECOND_STOP_PX);
  act(() => vi.advanceTimersByTime(2000));

  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
});

test("na vertical a lista rola e a linha não participa", () => {
  const { onCommit, slider, row } = setup();

  pointer(slider, "pointerdown", 100, 10);
  pointer(slider, "pointermove", 104, 60);
  pointer(slider, "pointermove", 100 + SWIPE_STOP_PX, 120);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX, 120);

  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
});

test("depois de um arraste o clique que o ponteiro solta é engolido; o toque simples abre o detalhe", () => {
  const { slider, link } = setup();
  const clicked = vi.fn((click: MouseEvent) => click.preventDefault());
  link.addEventListener("click", clicked);

  fireEvent.click(link);
  expect(clicked).toHaveBeenCalledTimes(1);

  dragTo(slider, 30);
  pointer(slider, "pointerup", 130);
  fireEvent.click(link);
  expect(clicked).toHaveBeenCalledTimes(1);
});

test("com movimento reduzido os três momentos acontecem ao soltar, sem animação", () => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  try {
    const { onCommit, onChange, onLeave, slider, row } = setup();

    dragTo(slider, SWIPE_STOP_PX);
    pointer(slider, "pointerup", 100 + SWIPE_STOP_PX);

    expect(onCommit).toHaveBeenCalledWith(DONE);
    expect(onChange).toHaveBeenCalledWith(DONE);
    expect(onLeave).toHaveBeenCalledWith(DONE);
    expect(row).toHaveAttribute("data-phase", "idle");
  } finally {
    window.matchMedia = original;
  }
});

test("soltar fora da linha ainda encerra o gesto: o documento ouve o fim enquanto o dedo esta embaixo", () => {
  const { onCommit, slider } = setup();
  dragTo(slider, SWIPE_STOP_PX);
  pointer(document.body, "pointerup", 100 + SWIPE_STOP_PX);
  expect(onCommit).toHaveBeenCalledWith(DONE);
});

test("cancelar fora da linha devolve a linha ao lugar sem chamar nada", () => {
  const { onCommit, slider, row } = setup();
  dragTo(slider, SWIPE_STOP_PX);
  pointer(document.body, "pointercancel", 100 + SWIPE_STOP_PX);
  act(() => vi.runAllTimers());
  expect(onCommit).not.toHaveBeenCalled();
  expect(offsetOf(row)).toBe("0px");
});

test("pelo teclado: Alt+Shift+setas valem as paradas, e o link anuncia as teclas", () => {
  const { onCommit, link } = setup();
  expect(link.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+ArrowRight Alt+Shift+ArrowDown Alt+Shift+ArrowLeft");
  const hint = document.getElementById(link.getAttribute("aria-describedby") ?? "");
  expect(hint?.textContent).toContain("Alt+Shift+seta para baixo: Cancelar.");

  fireEvent.keyDown(link, { key: "ArrowRight" });
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.keyDown(link, { key: "ArrowDown", altKey: true, shiftKey: true });
  expect(onCommit).toHaveBeenCalledWith(CANCEL);
});

test("pelo teclado, a seta para a esquerda vale a acao da esquerda", () => {
  const { onCommit, link } = setup({ toRightSecond: null });
  expect(link.getAttribute("aria-keyshortcuts")).toBe("Alt+Shift+ArrowRight Alt+Shift+ArrowLeft");
  fireEvent.keyDown(link, { key: "ArrowLeft", altKey: true, shiftKey: true });
  expect(onCommit).toHaveBeenCalledWith(RESERVE);
});

test("o arrastar nativo de um link da linha fica bloqueado: com o mouse ele cancelaria o deslizar no primeiro passo", () => {
  const { link } = setup();
  const drag = new Event("dragstart", { bubbles: true, cancelable: true });
  link.dispatchEvent(drag);
  expect(drag.defaultPrevented).toBe(true);
});

test("a linha que sai da tela no meio da animacao (outra aba, um filtro) ainda entrega o fim do gesto, uma vez so", () => {
  const onLeave = vi.fn();
  const onChange = vi.fn();
  const { unmount } = render(
    <ul>
      <SwipeRow toRight={DONE} toLeft={null} onCommit={() => {}} onChange={onChange} onLeave={onLeave} variant="task">
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );
  const slider = screen.getByRole("link", { name: "Pagar a fatura" }).parentElement as HTMLElement;
  dragTo(slider, SWIPE_STOP_PX + 6);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX + 6);

  unmount();
  expect(onLeave).toHaveBeenCalledTimes(1);
  expect(onLeave).toHaveBeenCalledWith(DONE);
  // O estado antecipado nao vem: quem vale e a releitura depois da gravacao.
  expect(onChange).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(3000));
  expect(onLeave).toHaveBeenCalledTimes(1);
});

test("a linha que terminou o gesto e depois sai da tela nao entrega o fim de novo", () => {
  const onLeave = vi.fn();
  const { unmount } = render(
    <ul>
      <SwipeRow toRight={DONE} toLeft={null} onCommit={() => {}} onLeave={onLeave} variant="task">
        <a href="/detalhe">Pagar a fatura</a>
      </SwipeRow>
    </ul>,
  );
  const slider = screen.getByRole("link", { name: "Pagar a fatura" }).parentElement as HTMLElement;
  dragTo(slider, SWIPE_STOP_PX + 6);
  pointer(slider, "pointerup", 100 + SWIPE_STOP_PX + 6);
  act(() => vi.advanceTimersByTime(3000));
  expect(onLeave).toHaveBeenCalledTimes(1);

  unmount();
  expect(onLeave).toHaveBeenCalledTimes(1);
});

/** Um ponteiro com id: o jsdom não tem `PointerEvent`, então o id entra no mouse. */
function touch(target: Element | Document, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, pointerId: number) {
  const press = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 });
  Object.defineProperty(press, "pointerId", { value: pointerId });
  fireEvent(target, press);
}

test("outro ponteiro que solta fora da linha não conclui nem cancela o gesto do primeiro", () => {
  const { onCommit, slider, row } = setup();

  touch(slider, "pointerdown", 100, 1);
  touch(slider, "pointermove", 100 + SWIPE_STOP_PX / 2, 1);
  touch(slider, "pointermove", 100 + SWIPE_STOP_PX, 1);
  expect(row).toHaveAttribute("data-phase", "drag");

  // O segundo dedo solta fora da linha, longe do primeiro, e o cancelamento dele tampouco vale.
  touch(document.body, "pointerup", 100 - SWIPE_STOP_PX, 2);
  touch(document.body, "pointercancel", 0, 2);
  expect(row).toHaveAttribute("data-phase", "drag");
  expect(onCommit).not.toHaveBeenCalled();

  // O segundo dedo na linha também não inicia nem mexe nada.
  touch(slider, "pointerdown", 50, 2);
  touch(slider, "pointermove", -300, 2);
  touch(slider, "pointerup", -300, 2);
  expect(row).toHaveAttribute("data-phase", "drag");

  // O primeiro solta fora da linha e o gesto termina com as coordenadas dele.
  touch(document.body, "pointerup", 100 + SWIPE_STOP_PX, 1);
  expect(row).not.toHaveAttribute("data-phase", "drag");
  act(() => vi.advanceTimersByTime(2000));
  expect(onCommit).toHaveBeenCalledWith(DONE);
});

test("só a linha com alguma ação reserva o gesto horizontal (touch-action) para si", () => {
  const css = readFileSync(join(__dirname, "SwipeRow.module.css"), "utf8");
  // O gesto horizontal so e da linha pelo seletor que exige as acoes; o bloco base nao o reserva.
  expect(css).toMatch(/\.swipe\[data-enabled="true"\] \.swipeRow\s*\{[^}]*touch-action:\s*pan-y/);
  expect(css.replace(/\.swipe\[data-enabled="true"\] \.swipeRow[^}]*\}/, "")).not.toMatch(/touch-action:\s*pan-y/);

  const enabled = setup();
  expect(enabled.row).toHaveAttribute("data-enabled", "true");
  cleanup();
  const readOnly = setup({ toRight: null, toLeft: null, toRightSecond: null });
  expect(readOnly.row).not.toHaveAttribute("data-enabled");
});

test("o que vai em `after` fica fora do gesto e das teclas da linha", () => {
  const { onCommit, row } = setup({ after: <button type="button">Subtarefa</button> });
  const child = screen.getByRole("button", { name: "Subtarefa" });

  touch(child, "pointerdown", 100, 1);
  touch(child, "pointermove", 100 + SWIPE_STOP_PX, 1);
  touch(child, "pointerup", 100 + SWIPE_STOP_PX, 1);
  fireEvent.keyDown(child, { key: "ArrowRight", altKey: true, shiftKey: true });
  act(() => vi.advanceTimersByTime(2000));

  expect(row).toHaveAttribute("data-phase", "idle");
  expect(onCommit).not.toHaveBeenCalled();
  expect(row).toContainElement(child);
});
