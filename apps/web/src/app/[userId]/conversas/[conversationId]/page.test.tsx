import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi } from "@/test/fake-api";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/user-1/conversas/chat-1" }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { default: ConversationPage } = await import("./page");

beforeEach(() => {
  const api = createFakeApi({
    areas: [requestsArea()],
    seed: { requests: [requestFixture({ id: "chat-1", kind: "chat", status: "completed", situation: "reviewed", title: "Treinos da semana" })] },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
});

test("a pagina da conversa abre o detalhe do id da rota, lendo so a conversa", async () => {
  render(await ConversationPage({ params: Promise.resolve({ userId: "user-1", conversationId: "chat-1" }) }));

  expect(await screen.findByRole("heading", { level: 1, name: "Treinos da semana" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Conversa" })).toBeInTheDocument();
  const paths = net.authedFetch.mock.calls.map(([path]) => String(path));
  expect(paths.some((path) => path.includes("/api/requests/chat-1"))).toBe(true);
  expect(paths.some((path) => path.includes("/api/tasks"))).toBe(false);
});

test("a pagina de uma conversa que nao existe diz que nao a achou", async () => {
  render(await ConversationPage({ params: Promise.resolve({ userId: "user-1", conversationId: "nada" }) }));
  expect(await screen.findByText("Conversa não encontrada.")).toBeInTheDocument();
});
