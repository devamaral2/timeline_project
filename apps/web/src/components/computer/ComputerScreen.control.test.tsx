import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FakeSocket } from "./fake-socket";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/computador",
}));
const api = vi.hoisted(() => ({ getComputerScreenState: vi.fn(), createComputerScreenTicket: vi.fn() }));
vi.mock("@/lib/api/computer", () => api);
vi.mock("@/lib/api/computer-power", () => ({ wakeComputer: vi.fn(async () => ({ state: "running" })) }));

const vnc = vi.hoisted(() => ({ opened: [] as FakeScreen[] }));
interface FakeScreen extends EventTarget {
  channel: FakeSocket;
  viewOnly: boolean;
  focusOnClick: boolean;
  /** O que passou do canal ao noVNC, pelo `onmessage` que ele instala. */
  received: unknown[];
  focused: number;
}
vi.mock("@novnc/novnc", () => ({
  default: class extends EventTarget {
    viewOnly = false;
    focusOnClick = true;
    received: unknown[] = [];
    focused = 0;
    constructor(
      _target: HTMLElement,
      readonly channel: FakeSocket,
    ) {
      super();
      // Como o `Websock.attach` do noVNC: ele escuta depois de quem criou o canal.
      channel.addEventListener("message", (event) => this.received.push((event as MessageEvent).data));
      vnc.opened.push(this as unknown as FakeScreen);
    }
    focus() {
      this.focused += 1;
    }
    disconnect() {
      this.channel.close();
    }
  },
}));

const { ComputerScreen } = await import("./ComputerScreen");
const { ScreenShortcut } = await import("./ScreenShortcut");

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.opened.length = 0;
  vnc.opened.length = 0;
  api.getComputerScreenState.mockReset().mockResolvedValue({ state: "ready" });
  api.createComputerScreenTicket.mockReset().mockResolvedValue({ ticket: "id.segredo" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const advance = (milliseconds = 0) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
const status = () => screen.getByRole("status");
const button = (name: string) => screen.queryByRole("button", { name });
const last = () => ({ socket: FakeSocket.opened.at(-1)!, novnc: vnc.opened.at(-1)! });
const click = (name: string) => act(async () => screen.getByRole("button", { name }).click());
const fromBox = (message: Record<string, unknown>) => act(async () => last().socket.receive({ type: "control", ...message }));
const sent = () => last().socket.sent.map((text) => JSON.parse(text));

/** A pagina aberta e ao vivo. */
async function live() {
  const view = render(<ComputerScreen userId="user-1" />);
  await advance();
  await advance();
  await act(async () => {
    last().socket.open();
    last().novnc.dispatchEvent(new Event("connect"));
  });
  return view;
}

/** Cai e volta. */
async function reconnect() {
  await act(async () => void last().novnc.dispatchEvent(new Event("disconnect")));
  await advance(1000);
  await advance();
  await act(async () => {
    last().socket.open();
    last().novnc.dispatchEvent(new Event("connect"));
  });
}

test("assumir pede o controle ao box; o mouse e o teclado so ligam quando o box confirma", async () => {
  await live();
  expect(status()).toHaveTextContent("Ao vivo. É só para ver: toque em Assumir");
  expect(sent()).toEqual([]);

  await click("Assumir o controle");
  expect(sent()).toEqual([{ type: "control.take" }]);
  expect(last().novnc.viewOnly).toBe(true);

  await fromBox({ state: "waiting" });
  expect(status()).toHaveTextContent("Esperando o agente terminar a ação em andamento");
  expect(last().novnc.viewOnly).toBe(true);
  expect(button("Cancelar")).toBeInTheDocument();

  await fromBox({ state: "controlling", token: "passe-1" });
  expect(status()).toHaveTextContent("Você está no controle. O agente espera até você devolver.");
  expect(last().novnc.viewOnly).toBe(false);
  expect(last().novnc.focusOnClick).toBe(true);
  expect(last().novnc.focused).toBe(1);
});

test("o quadro de texto do controle nao chega ao noVNC; os bytes chegam", async () => {
  await live();

  await fromBox({ state: "waiting" });
  const bytes = new ArrayBuffer(4);
  await act(async () => last().socket.receive(bytes));

  expect(last().novnc.received).toEqual([bytes]);
});

test("devolver pede ao box e a pagina volta a so olhar", async () => {
  await live();
  await click("Assumir o controle");
  await fromBox({ state: "controlling", token: "passe-1" });

  await click("Devolver ao agente");
  expect(sent().at(-1)).toEqual({ type: "control.release" });
  expect(last().novnc.viewOnly).toBe(true);
  await fromBox({ state: "viewing", reason: "released" });

  expect(status()).toHaveTextContent("Ao vivo. É só para ver");
  expect(button("Assumir o controle")).toBeInTheDocument();
  // Devolveu: uma reconexao nao retoma nada.
  await reconnect();
  expect(sent()).toEqual([]);
});

test("outra aba assumiu: esta avisa, volta a so olhar e nao tenta retomar", async () => {
  await live();
  await click("Assumir o controle");
  await fromBox({ state: "controlling", token: "passe-1" });

  await fromBox({ state: "viewing", reason: "taken" });

  expect(status()).toHaveTextContent("Outra aba assumiu o controle. Aqui é só para ver.");
  expect(last().novnc.viewOnly).toBe(true);
  await reconnect();
  expect(sent()).toEqual([]);
});

test("a conexao caiu com o controle: a pagina o retoma com o passe", async () => {
  await live();
  await click("Assumir o controle");
  await fromBox({ state: "controlling", token: "passe-1" });

  await reconnect();

  expect(sent()).toEqual([{ type: "control.resume", token: "passe-1" }]);
  expect(last().novnc.viewOnly).toBe(true);
  await fromBox({ state: "controlling", token: "passe-1" });
  expect(last().novnc.viewOnly).toBe(false);
});

test("voltou tarde demais: diz que o controle voltou para o agente", async () => {
  await live();
  await click("Assumir o controle");
  await fromBox({ state: "controlling", token: "passe-1" });
  await reconnect();

  await fromBox({ state: "viewing", reason: "expired" });

  expect(status()).toHaveTextContent("O controle voltou para o agente.");
  expect(button("Assumir o controle")).toBeInTheDocument();
});

test("sem estar ao vivo nao ha botao de controle", async () => {
  render(<ComputerScreen userId="user-1" />);
  await advance();
  await advance();

  expect(button("Assumir o controle")).not.toBeInTheDocument();
});

test("a tela cheia leva junto o aviso e o botao de devolver, e o Esc do navegador volta o botao", async () => {
  let element: Element | null = null;
  const change = (next: Element | null) => {
    element = next;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  const asked = vi.fn(async function (this: Element) {
    change(this);
  });
  const left = vi.fn(async () => change(null));
  Object.defineProperties(document, {
    fullscreenEnabled: { configurable: true, value: true },
    fullscreenElement: { configurable: true, get: () => element },
    exitFullscreen: { configurable: true, value: left },
  });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { configurable: true, value: asked });
  try {
    await live();
    await click("Assumir o controle");
    await fromBox({ state: "controlling", token: "passe-1" });

    await click("Tela cheia");
    expect(element).toContainElement(screen.getByRole("status"));
    expect(element).toContainElement(button("Devolver ao agente"));
    expect(element).toContainElement(screen.getByTestId("tela-do-computador"));

    await act(async () => change(null));
    await click("Tela cheia");
    await click("Sair da tela cheia");
    expect(left).toHaveBeenCalledTimes(1);
    expect(button("Tela cheia")).toBeInTheDocument();
    // Entrar e sair nao mexe no controle nem na ligacao.
    expect(sent()).toEqual([{ type: "control.take" }]);
    expect(vnc.opened).toHaveLength(1);

    // A ligacao cai em tela cheia: some o controle, fica a saida.
    await click("Tela cheia");
    await act(async () => void last().novnc.dispatchEvent(new Event("disconnect")));
    expect(button("Devolver ao agente")).not.toBeInTheDocument();
    expect(button("Sair da tela cheia")).toBeInTheDocument();
  } finally {
    for (const name of ["fullscreenEnabled", "fullscreenElement", "exitFullscreen"]) Reflect.deleteProperty(document, name);
    Reflect.deleteProperty(HTMLElement.prototype, "requestFullscreen");
  }
});

test("sem tela cheia no navegador nao ha botao dela", async () => {
  await live();
  expect(button("Assumir o controle")).toBeInTheDocument();
  expect(button("Tela cheia")).not.toBeInTheDocument();
});

test("o atalho da conversa diz quando o agente espera a pessoa devolver a tela", () => {
  const view = render(<ScreenShortcut userId="user-1" />);
  expect(screen.getByRole("link")).toHaveTextContent("O agente está usando o computador: ver a tela");

  view.rerender(<ScreenShortcut userId="user-1" waiting />);

  expect(screen.getByRole("link")).toHaveTextContent("O agente está esperando você devolver a tela: abrir a tela");
  expect(screen.getByRole("link")).toHaveAttribute("href", "/user-1/computador");
});
