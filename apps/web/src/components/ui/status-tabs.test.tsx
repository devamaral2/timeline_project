import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PAGE_EDGE_PX, pagePosition, pageTarget, StatusPager, type StatusTab } from "./status-tabs";

type Key = "a" | "b" | "c" | "d";
const TABS: StatusTab<Key>[] = [
  { key: "a", name: "Em aberto", icon: <svg data-glyph="a" />, count: 2, color: "foreground" },
  { key: "b", name: "Reservadas", icon: <svg data-glyph="b" />, count: 3, color: "warning" },
  { key: "c", name: "Feitas", icon: <svg data-glyph="c" />, count: 0, color: "success" },
  { key: "d", name: "Canceladas", icon: <svg data-glyph="d" />, count: 1, color: "destructive" },
];

function Harness({ onPick }: { onPick?: (key: Key) => void }) {
  const [value, setValue] = useState<Key>("a");
  return (
    <StatusPager
      label="Status"
      idPrefix="t"
      tabs={TABS}
      value={value}
      onChange={(key) => {
        onPick?.(key);
        setValue(key);
      }}
      renderPanel={(key) => (
        <div data-testid={`painel-${key}`}>
          <ul>
            <li data-testid={`linha-${key}`}>Linha {key}</li>
          </ul>
          <p data-testid={`vazio-${key}`}>Painel {key}</p>
        </div>
      )}
    />
  );
}

/** O jsdom nao tem o tipo de ponteiro: o gesto usa o mouse com o nome do ponteiro (o React le `clientX` dele). */
const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y = 10) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name},`) });
const rootOf = () => screen.getByRole("tablist").parentElement as HTMLElement;
const pos = () => rootOf().style.getPropertyValue("--pos");
const openness = () => TABS.map((_, index) => rootOf().querySelector<HTMLElement>(`[data-tab="${index}"]`)?.style.getPropertyValue("--a"));

const original = window.matchMedia;
/** Movimento reduzido: o trilho assenta na hora, sem quadros. */
const reduceMotion = () => {
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
};
let clock = 0;
beforeEach(() => {
  reduceMotion();
  clock = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  window.matchMedia = original;
  vi.restoreAllMocks();
});

test("o cabecalho mostra o nome do status aberto, sem o \"N de M\", e um segmento por status", () => {
  render(<Harness />);

  const titles = [...rootOf().querySelectorAll<HTMLElement>("[aria-hidden] > [data-tab]")];
  expect(titles.map((entry) => entry.textContent)).toEqual(["Em aberto", "Reservadas", "Feitas", "Canceladas"]);
  expect(titles.map((entry) => entry.getAttribute("data-open"))).toEqual(["true", "false", "false", "false"]);
  expect(rootOf().textContent).not.toMatch(/ de \d/);

  fireEvent.click(tab("Reservadas"));
  expect(titles.map((entry) => entry.getAttribute("data-open"))).toEqual(["false", "true", "false", "false"]);
});

test("cada coluna e um glifo e uma contagem sem nome, com o nome no rotulo; so a aberta esta aberta", () => {
  render(<Harness />);

  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((entry) => entry.getAttribute("aria-label"))).toEqual(["Em aberto, 2", "Reservadas, 3", "Feitas, 0", "Canceladas, 1"]);
  expect(tabs.map((entry) => entry.textContent)).toEqual(["2", "3", "0", "1"]);
  expect(tabs.map((entry) => entry.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
  expect(tabs.map((entry) => entry.getAttribute("data-color"))).toEqual(["foreground", "warning", "success", "destructive"]);
  expect(openness()).toEqual(["1.000", "0.000", "0.000", "0.000"]);
  expect(pos()).toBe("0.0000");
  // Em repouso so o painel aberto existe.
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  expect(screen.queryByTestId("painel-b")).toBeNull();
});

test("tocar numa coluna vai ate ela e o fio acompanha", () => {
  render(<Harness />);

  fireEvent.click(tab("Feitas"));
  expect(tab("Feitas")).toHaveAttribute("aria-selected", "true");
  expect(screen.getByTestId("painel-c")).toBeInTheDocument();
  expect(pos()).toBe("2.0000");
  expect(openness()).toEqual(["0.000", "0.000", "1.000", "0.000"]);
});

test("as setas, Home e End trocam de aba", () => {
  render(<Harness />);

  fireEvent.keyDown(tab("Em aberto"), { key: "ArrowRight" });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tab("Reservadas"), { key: "End" });
  expect(tab("Canceladas")).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tab("Canceladas"), { key: "ArrowRight" });
  expect(tab("Em aberto")).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tab("Em aberto"), { key: "ArrowLeft" });
  expect(tab("Canceladas")).toHaveAttribute("aria-selected", "true");
});

test("arrastar a partir da faixa anda o trilho com o dedo: o fio e as colunas acompanham, e arremessar assenta no vizinho", () => {
  const onPick = vi.fn();
  render(<Harness onPick={onPick} />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 600);
  clock += 10;
  pointer(target, "pointermove", 500);
  // A meio caminho entre as duas primeiras colunas (a janela do jsdom tem 1024): o fio esta entre elas e as duas estao meio abertas.
  expect(Number(pos())).toBeGreaterThan(0);
  expect(Number(pos())).toBeLessThan(1);
  // Os nomes dos dois status estao meio abertos tambem: um esmaece enquanto o outro aparece.
  const titles = [...rootOf().querySelectorAll<HTMLElement>("[aria-hidden] > [data-tab]")];
  expect(Number(titles[0]?.style.getPropertyValue("--a"))).toBeLessThan(1);
  expect(Number(titles[1]?.style.getPropertyValue("--a"))).toBeGreaterThan(0);
  expect(Number(openness()[0])).toBeLessThan(1);
  expect(Number(openness()[1])).toBeGreaterThan(0);
  // Os paineis vizinhos existem enquanto o trilho anda, mas so o aberto e painel para o leitor de tela.
  expect(screen.getByTestId("painel-b")).toBeInTheDocument();
  clock += 10;
  pointer(target, "pointermove", 450);
  pointer(target, "pointerup", 450);

  expect(onPick).toHaveBeenCalledWith("b");
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(pos()).toBe("1.0000");
  expect(screen.queryByTestId("painel-a")).toBeNull();
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
});

test("um arrasto curto e lento volta ao painel de onde saiu; um longo e lento assenta no mais perto", () => {
  const onPick = vi.fn();
  render(<Harness onPick={onPick} />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 600);
  clock += 400;
  pointer(target, "pointermove", 560);
  clock += 400;
  pointer(target, "pointerup", 560);
  expect(onPick).not.toHaveBeenCalled();
  expect(pos()).toBe("0.0000");
  expect(tab("Em aberto")).toHaveAttribute("aria-selected", "true");

  // 700 px de 1024 passam da metade de um painel, com o dedo parado no fim.
  pointer(target, "pointerdown", 900);
  clock += 1500;
  pointer(target, "pointermove", 200);
  clock += 1500;
  pointer(target, "pointermove", 200);
  clock += 1500;
  pointer(target, "pointerup", 200);
  expect(onPick).toHaveBeenCalledWith("b");
  expect(pos()).toBe("1.0000");
});

test("alem das pontas o trilho cede, e nao passa delas ao soltar", () => {
  const onPick = vi.fn();
  render(<Harness onPick={onPick} />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 100);
  clock += 10;
  pointer(target, "pointermove", 500);
  // O dedo andou 400 px para a direita, o que seria -0,39 painel; a mola deixa so 0,3 disso.
  expect(Number(pos())).toBeCloseTo(-0.3 * (400 / 1024), 3);
  pointer(target, "pointerup", 500);
  expect(onPick).not.toHaveBeenCalled();
  expect(pos()).toBe("0.0000");

  expect(pagePosition(3, -400, 1024, 4)).toBeCloseTo(3 + 0.3 * (400 / 1024), 5);
});

test("um arrasto que comeca no meio de uma linha nao anda o trilho", () => {
  render(<Harness />);

  const middle = screen.getByTestId("linha-a");
  pointer(middle, "pointerdown", 500);
  clock += 10;
  pointer(middle, "pointermove", 300);
  pointer(middle, "pointerup", 300);
  expect(pos()).toBe("0.0000");
  expect(tab("Em aberto")).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByTestId("painel-b")).toBeNull();
});

test("um arrasto que comeca fora das linhas anda o trilho: o vazio do painel e o fundo da tela abaixo da lista", () => {
  render(<Harness />);

  // Do vazio do painel, para a esquerda: o trilho vai ao painel seguinte.
  const empty = screen.getByTestId("vazio-a");
  pointer(empty, "pointerdown", 500);
  clock += 10;
  pointer(empty, "pointermove", 300);
  expect(Number(pos())).toBeGreaterThan(0);
  pointer(empty, "pointerup", 300);
  expect(pos()).toBe("1.0000");

  // Do fundo da tela, para a direita: volta ao primeiro.
  pointer(document.body, "pointerdown", 300);
  clock += 10;
  pointer(document.body, "pointermove", 500);
  expect(Number(pos())).toBeLessThan(1);
  pointer(document.body, "pointerup", 500);
  expect(pos()).toBe("0.0000");
});

test("um botao fora do trilho e uma folha aberta ficam com o toque", () => {
  render(
    <>
      <Harness />
      <button type="button">Barra</button>
    </>,
  );

  const outside = screen.getByRole("button", { name: "Barra" });
  pointer(outside, "pointerdown", 500);
  pointer(outside, "pointermove", 300);
  pointer(outside, "pointerup", 300);
  expect(pos()).toBe("0.0000");

  const sheet = document.createElement("div");
  sheet.setAttribute("aria-modal", "true");
  document.body.append(sheet);
  pointer(screen.getByTestId("vazio-a"), "pointerdown", 500);
  pointer(screen.getByTestId("vazio-a"), "pointermove", 300);
  pointer(screen.getByTestId("vazio-a"), "pointerup", 300);
  expect(pos()).toBe("0.0000");
  sheet.remove();
});

test("dentro de uma folha o arrasto anda o trilho dela, e a conta por extenso vai no nome da aba", () => {
  render(
    <div role="dialog" aria-modal="true" aria-label="Folha">
      <StatusPager
        label="Tipos"
        idPrefix="f"
        pinned
        tabs={TABS.map((tab) => ({ ...tab, detail: `${tab.count} de 9` }))}
        value="a"
        onChange={() => undefined}
        renderPanel={(key) => <p data-testid={`folha-${key}`}>vazio</p>}
      />
    </div>,
  );
  const pos = () => (screen.getByRole("tablist").closest("[style]") as HTMLElement).style.getPropertyValue("--pos");
  expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName(`${TABS[0]?.name}, ${TABS[0]?.count} de 9`);
  pointer(screen.getByTestId("folha-a"), "pointerdown", 500);
  pointer(screen.getByTestId("folha-a"), "pointermove", 300);
  expect(Number(pos())).toBeGreaterThan(0);
});

test("um arrasto que comeca a ate 24 px da borda da tela anda o trilho, e a linha embaixo nao o ouve", () => {
  const rowDown = vi.fn();
  render(
    <StatusPager
      label="Status"
      idPrefix="e"
      tabs={TABS}
      value="a"
      onChange={() => {}}
      renderPanel={() => (
        <ul>
          <li data-testid="linha" onPointerDown={rowDown}>
            linha
          </li>
        </ul>
      )}
    />,
  );

  const row = screen.getByTestId("linha");
  // Dentro da zona da borda (esquerda) o trilho tem o toque e a linha nem o ve.
  pointer(row, "pointerdown", PAGE_EDGE_PX - 1);
  expect(rowDown).not.toHaveBeenCalled();
  pointer(row, "pointermove", 300);
  expect(Number(pos())).toBeLessThan(0);
  pointer(row, "pointerup", 300);

  // A borda da direita tambem: a janela do jsdom tem 1024 de largura.
  pointer(row, "pointerdown", window.innerWidth - PAGE_EDGE_PX + 1);
  expect(rowDown).not.toHaveBeenCalled();
  pointer(row, "pointerup", window.innerWidth - PAGE_EDGE_PX + 1);

  // Fora das duas zonas a linha ouve o toque normalmente.
  pointer(row, "pointerdown", PAGE_EDGE_PX + 1);
  expect(rowDown).toHaveBeenCalledTimes(1);
});

test("um arrasto na vertical nao anda o trilho e a rolagem segue", () => {
  render(<Harness />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 500, 10);
  clock += 10;
  pointer(target, "pointermove", 510, 200);
  pointer(target, "pointerup", 510, 200);
  expect(pos()).toBe("0.0000");
  expect(screen.queryByTestId("painel-b")).toBeNull();
});

test("o clique que segue um arrasto e engolido, e o seguinte vale", () => {
  render(<Harness />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 600);
  clock += 10;
  pointer(target, "pointermove", 450);
  pointer(target, "pointerup", 450);
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  // O navegador solta um clique no fim do arrasto: ele nao escolhe a aba que estava embaixo do dedo.
  fireEvent.click(tab("Canceladas"));
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  fireEvent.click(tab("Canceladas"));
  expect(tab("Canceladas")).toHaveAttribute("aria-selected", "true");
});

test("o trilho assenta por velocidade e dentro das pontas", () => {
  expect(pageTarget(0.4, 0, 4)).toBe(0);
  expect(pageTarget(0.6, 0, 4)).toBe(1);
  // Um arremesso para a esquerda (velocidade negativa) vale o painel seguinte, mesmo antes da metade.
  expect(pageTarget(0.1, -0.5, 4)).toBe(1);
  expect(pageTarget(1.9, 0.5, 4)).toBe(1);
  expect(pageTarget(3, -2, 4)).toBe(3);
  expect(pageTarget(0, 2, 4)).toBe(0);
});

test("sem movimento reduzido o trilho anda ate o painel pedido, quadro a quadro", async () => {
  window.matchMedia = original;
  vi.restoreAllMocks();
  // No navegador o instante que o quadro recebe e `performance.now()` contam do mesmo zero; no jsdom o quadro conta da criacao da
  // janela e `performance.now()` do inicio do processo. A diferenca e o tempo que o arquivo levou para carregar (0,4 s numa maquina
  // livre, varios segundos com ela ocupada), e o trilho so chega depois de ela passar. Aqui o quadro recebe o instante do mesmo relogio.
  const frame = window.requestAnimationFrame.bind(window);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frame(() => callback(performance.now())));
  render(<Harness />);

  fireEvent.click(tab("Reservadas"));
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  await vi.waitFor(() => expect(pos()).toBe("1.0000"), { timeout: 3000 });
  // O painel de saida some no fim da animacao, um quadro depois de o trilho chegar.
  await vi.waitFor(() => expect(screen.queryByTestId("painel-a")).toBeNull());
});

test("a coluna de um tipo (cor kind) leva o matiz, e a faixa tem a linha interna que anda de lado", () => {
  render(
    <StatusPager
      label="Tipos"
      idPrefix="k"
      tabs={[
        { key: "a", name: "Nota", icon: <svg />, count: 1, color: "kind", hue: 187.8 },
        { key: "b", name: "Desconhecido", icon: <svg />, count: 1, color: "foreground", hue: null },
      ]}
      value="a"
      onChange={() => {}}
      renderPanel={() => <p>painel</p>}
    />,
  );

  const [first, second] = screen.getAllByRole("tab");
  expect(first).toHaveAttribute("data-color", "kind");
  expect(first?.style.getPropertyValue("--k-hue")).toBe("187.8");
  expect(second).toHaveAttribute("data-color", "foreground");
  expect(second?.style.getPropertyValue("--k-hue")).toBe("");
  expect(first?.parentElement?.className).toContain("stripRow");
});

test("a medida das colunas: igual por padrao, pelo conteudo quando pedido", () => {
  render(<Harness />);
  expect(screen.getByRole("tablist")).toHaveAttribute("data-sizing", "equal");
});

function Sized() {
  const [value, setValue] = useState<Key>("a");
  return <StatusPager label="Status" idPrefix="c" tabs={TABS} value={value} onChange={setValue} sizing="content" renderPanel={(key) => <p>Painel {key}</p>} />;
}

test("na medida content, com mais colunas do que cabem, a faixa anda de lado ate a coluna aberta", () => {
  reduceMotion();
  const scrollTo = HTMLElement.prototype.scrollTo;
  // O jsdom nao tem layout: a faixa tem 200 px de vista e 400 de linha, e cada coluna 100 px.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "tablist" ? 200 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "tablist" ? 400 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
    return Number(this.dataset.tab ?? 0) * 100;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.tab != null ? 100 : 0;
  });
  const scrolled: number[] = [];
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options === "object" && this.getAttribute("role") === "tablist") scrolled.push(options.left ?? 0);
  } as typeof HTMLElement.prototype.scrollTo;
  render(<Sized />);
  expect(screen.getByRole("tablist")).toHaveAttribute("data-sizing", "content");

  // A terceira coluna (200 a 300) fica no meio da vista de 200: a faixa anda 150.
  fireEvent.click(tab("Feitas"));
  expect(scrolled.at(-1)).toBe(150);
  // A ultima so anda ate a ponta (400 - 200).
  fireEvent.click(tab("Canceladas"));
  expect(scrolled.at(-1)).toBe(200);
  HTMLElement.prototype.scrollTo = scrollTo;
});

test("um arrasto interrompido (pointercancel) assenta no painel mais perto e a escolha acompanha o painel", () => {
  const onPick = vi.fn();
  render(<Harness onPick={onPick} />);

  const target = tab("Em aberto");
  pointer(target, "pointerdown", 900);
  clock += 1500;
  pointer(target, "pointermove", 200);
  clock += 1500;
  pointer(target, "pointercancel", 200);

  expect(pos()).toBe("1.0000");
  expect(onPick).toHaveBeenCalledWith("b");
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
});
