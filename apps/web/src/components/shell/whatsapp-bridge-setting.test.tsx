import type { WhatsAppBridgeDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { QR_SVG, whatsappArea } from "@/test/fake-api/whatsapp";

// A tela troca o authedFetch pela API falsa: a rede inteira passa por ela.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { WhatsAppBridgeSetting } = await import("./whatsapp-bridge-setting");

let api: FakeApi;

function install(options: { owner: boolean; bridge?: WhatsAppBridgeDto }) {
  api = createFakeApi({ areas: [whatsappArea(options)] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

test("o dono ve a ponte conectada e desde quando", async () => {
  install({ owner: true });
  render(<WhatsAppBridgeSetting />);

  const section = await screen.findByRole("region", { name: "Ponte do WhatsApp" });
  expect(section).toHaveTextContent("Conectada");
  expect(section).toHaveTextContent("08/12");
  expect(screen.queryByRole("img", { name: /QR code/ })).toBeNull();
});

test("pedindo o QR, a tela o mostra e explica onde le-lo, sem oferecer parear de novo", async () => {
  install({ owner: true, bridge: { enabled: true, status: "awaiting_qr", since: "2026-12-08T12:00:00.000Z", qrSvg: QR_SVG } });
  render(<WhatsAppBridgeSetting />);

  const qr = await screen.findByRole("img", { name: "QR code para parear o WhatsApp" });
  expect(qr.getAttribute("src")).toContain("data:image/svg+xml");
  expect(decodeURIComponent(qr.getAttribute("src") ?? "")).toContain("<svg");
  expect(screen.getByText(/Aparelhos conectados/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Parear de novo/ })).toBeNull();
});

test("a ponte caida avisa o motivo: desligada pelo celular pede parear; senao diz que tenta sozinha", async () => {
  install({ owner: true, bridge: { enabled: true, status: "disconnected", since: "2026-12-08T12:00:00.000Z", reason: "logged_out" } });
  const { unmount } = render(<WhatsAppBridgeSetting />);
  expect(await screen.findByText(/O celular desligou este aparelho/)).toBeInTheDocument();
  unmount();

  install({ owner: true, bridge: { enabled: true, status: "disconnected", since: "2026-12-08T12:00:00.000Z", reason: "connection_lost" } });
  render(<WhatsAppBridgeSetting />);
  expect(await screen.findByText(/tentando de novo sozinha/)).toBeInTheDocument();
});

test("parear de novo pede confirmacao, depois mostra o QR que a ponte pediu", async () => {
  install({ owner: true });
  render(<WhatsAppBridgeSetting />);
  fireEvent.click(await screen.findByRole("button", { name: "Parear de novo" }));

  // Antes de confirmar, nada foi apagado.
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Confirmar: apagar a sessão e parear" }));

  expect(await screen.findByRole("img", { name: "QR code para parear o WhatsApp" })).toBeInTheDocument();
  expect(api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/ai/whatsapp/pairing")).toHaveLength(1);
});

test("a tela consulta de novo enquanto espera o QR, que muda a cada poucos segundos", async () => {
  install({ owner: true, bridge: { enabled: true, status: "awaiting_qr", since: "2026-12-08T12:00:00.000Z", qrSvg: QR_SVG } });
  render(<WhatsAppBridgeSetting />);
  await screen.findByRole("img", { name: /QR code/ });
  const before = api.calls.length;

  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });

  await waitFor(() => expect(api.calls.length).toBeGreaterThan(before));
});

test("quem nao e o dono, ou o ambiente sem ponte, nao ve a secao", async () => {
  install({ owner: false });
  const { unmount } = render(<WhatsAppBridgeSetting />);
  await waitFor(() => expect(api.calls).toHaveLength(1));
  expect(screen.queryByRole("region", { name: "Ponte do WhatsApp" })).toBeNull();
  unmount();

  install({ owner: true, bridge: { enabled: false } });
  render(<WhatsAppBridgeSetting />);
  await waitFor(() => expect(api.calls).toHaveLength(1));
  expect(screen.queryByRole("region", { name: "Ponte do WhatsApp" })).toBeNull();
});
