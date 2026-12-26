import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { FakeSocket } from "./fake-socket";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/computador",
}));

const api = vi.hoisted(() => ({ getComputerScreenState: vi.fn(), createComputerScreenTicket: vi.fn() }));
vi.mock("@/lib/api/computer", () => api);
const power = vi.hoisted(() => ({ wakeComputer: vi.fn() }));
vi.mock("@/lib/api/computer-power", () => power);

const vnc = vi.hoisted(() => ({ opened: [] as FakeScreen[] }));
interface FakeScreen extends EventTarget {
  channel: FakeSocket;
  viewOnly: boolean;
  disconnected: boolean;
}
vi.mock("@novnc/novnc", () => ({
  default: class extends EventTarget {
    viewOnly = false;
    disconnected = false;
    constructor(
      _target: HTMLElement,
      readonly channel: FakeSocket,
    ) {
      super();
      vnc.opened.push(this);
    }
    disconnect() {
      this.disconnected = true;
    }
  },
}));

const { ComputerScreen } = await import("./ComputerScreen");

let online = true;
let tickets = 0;

beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  tickets = 0;
  vnc.opened.length = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.spyOn(window.navigator, "onLine", "get").mockImplementation(() => online);
  api.getComputerScreenState.mockReset().mockResolvedValue({ state: "ready" });
  power.wakeComputer.mockReset().mockResolvedValue({ state: "running" });
  api.createComputerScreenTicket.mockReset().mockImplementation(async () => ({ ticket: `id.segredo-${++tickets}` }));
});

afterEach(() => {
  cleanup();
  setReadOnly(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const advance = (milliseconds = 0) => act(() => vi.advanceTimersByTimeAsync(milliseconds));
const status = () => screen.getByRole("status");
const emit = (name: "connect" | "disconnect", index = vnc.opened.length - 1) => act(async () => void vnc.opened[index]!.dispatchEvent(new Event(name)));

async function open() {
  const view = render(<ComputerScreen userId="user-1" />);
  await advance();
  await advance();
  return view;
}

test("diz que está conectando, abre a tela só para ver com o bilhete no subprotocolo e diz que está ao vivo", async () => {
  await open();

  expect(status()).toHaveTextContent("Conectando ao seu computador");
  expect(vnc.opened).toHaveLength(1);
  const [first] = vnc.opened;
  expect(first!.channel.url).toBe(`ws://${window.location.host}/api/computer/screen`);
  expect(first!.channel.url).not.toContain("segredo");
  expect(first!.channel.protocols).toEqual(["binary", "bilhete.id.segredo-1"]);
  expect(first!.viewOnly).toBe(true);

  await emit("connect");
  expect(status()).toHaveTextContent("Ao vivo. É só para ver");
});

test("quando a conexão cai, avisa e reconecta sozinha com um bilhete novo", async () => {
  await open();
  await emit("connect");

  await emit("disconnect");
  expect(status()).toHaveTextContent("A conexão com o computador caiu. Tentando de novo");
  await advance(1000);
  await advance();

  expect(vnc.opened).toHaveLength(2);
  expect(vnc.opened[1]!.channel.protocols).toEqual(["binary", "bilhete.id.segredo-2"]);
  expect(status()).toHaveTextContent("caiu");
  await emit("connect");
  expect(status()).toHaveTextContent("Ao vivo");
});

test("sem internet avisa e, quando ela volta, conecta de novo", async () => {
  await open();
  await emit("connect");

  online = false;
  await act(async () => void window.dispatchEvent(new Event("offline")));
  expect(status()).toHaveTextContent("Você está sem internet");
  expect(vnc.opened[0]!.disconnected).toBe(true);
  await advance(60_000);
  expect(vnc.opened).toHaveLength(1);

  online = true;
  await act(async () => void window.dispatchEvent(new Event("online")));
  await advance();
  expect(vnc.opened).toHaveLength(2);
});

test.each([
  ["unreachable", "Não há computador disponível agora"],
  ["local_mode", "no modo local o computador não tem tela"],
  ["not_configured", "esta instalação não tem computador"],
])("sem computador (%s), diz em português e não abre conexão", async (reason, text) => {
  api.getComputerScreenState.mockResolvedValue({ state: "unavailable", reason });

  await open();

  expect(status()).toHaveTextContent(text);
  expect(api.createComputerScreenTicket).not.toHaveBeenCalled();
  expect(vnc.opened).toHaveLength(0);
});

test("o computador que está ligando aparece quando fica pronto", async () => {
  api.getComputerScreenState.mockResolvedValueOnce({ state: "starting" });

  await open();
  expect(status()).toHaveTextContent("Seu computador está ligando");
  await advance(3000);
  await advance();

  expect(vnc.opened).toHaveLength(1);
});

test("sair da página fecha a ligação e não tenta mais", async () => {
  const view = await open();
  await emit("connect");

  view.unmount();
  expect(vnc.opened[0]!.disconnected).toBe(true);
  await advance(60_000);

  expect(vnc.opened).toHaveLength(1);
});

test("o visitante do link da agenda não pede bilhete nem abre a tela", async () => {
  setReadOnly(true);

  await open();

  expect(screen.getByText(/só aparece para quem entrou na própria conta/)).toBeInTheDocument();
  expect(api.getComputerScreenState).not.toHaveBeenCalled();
  expect(api.createComputerScreenTicket).not.toHaveBeenCalled();
});

test("abrir a página acorda o computador, diz que está ligando e a tela entra sozinha quando ele fica pronto", async () => {
  power.wakeComputer.mockResolvedValueOnce({ state: "waking" }).mockResolvedValueOnce({ state: "waking" });
  await open();

  expect(power.wakeComputer).toHaveBeenCalledWith(false);
  expect(status()).toHaveTextContent("Seu computador está ligando");
  expect(api.getComputerScreenState).not.toHaveBeenCalled();

  await advance(2000);
  await advance();
  expect(vnc.opened).toHaveLength(1);
  await emit("connect");
  expect(status()).toHaveTextContent("Ao vivo");
});

test("sem vaga, diz quantos estão ligados e o máximo, e segue quando a vaga abre", async () => {
  power.wakeComputer.mockResolvedValueOnce({ state: "waiting", awake: 3, max: 3 });
  await open();

  expect(status()).toHaveTextContent("Esperando vaga: 3 de 3 computadores ligados.");
  expect(api.getComputerScreenState).not.toHaveBeenCalled();

  await advance(2000);
  await advance();
  expect(vnc.opened).toHaveLength(1);
});

test("não ligou: oferece tentar de novo, sem insistir sozinha, e o botão pede a tentativa na hora", async () => {
  power.wakeComputer.mockResolvedValueOnce({ state: "start_failed" });
  await open();

  expect(status()).toHaveTextContent("Seu computador não ligou.");
  await advance(60_000);
  expect(power.wakeComputer).toHaveBeenCalledTimes(1);

  await act(async () => screen.getByRole("button", { name: "Tentar de novo" }).click());
  await advance();
  await advance();

  expect(power.wakeComputer).toHaveBeenLastCalledWith(true);
  expect(vnc.opened).toHaveLength(1);
});

test("com a página aberta o uso é renovado; fechada, para", async () => {
  const view = await open();
  await advance(60_000);
  expect(power.wakeComputer).toHaveBeenCalledTimes(3);

  view.unmount();
  await advance(60_000);
  expect(power.wakeComputer).toHaveBeenCalledTimes(3);
});
