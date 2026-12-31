import { APP_CHAT_COMMAND_IDS } from "@repo/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { MobileNavigation } from "./mobile-navigation";

/** O que cada comando da barra "/" do chat faz fora do painel (ADR 0106): abrir a tela dele ou trocar o tema. */

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/user-1", useRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock("@/lib/session/use-session", () => ({ signOut: vi.fn(), useCurrentUser: () => ({ userId: "user-1", name: "Ana", email: null }) }));
// O painel tem os próprios testes; aqui ele só dispara o comando com o argumento.
vi.mock("@/components/hub/agent-chat-panel", () => ({
  AgentChatPanel: ({ onCommand }: { onCommand: (command: string, argument: string) => void }) =>
    APP_CHAT_COMMAND_IDS.map((id) => <button type="button" key={id} onClick={() => onCommand(id, id === "projects" ? "p1" : id === "theme" ? "dark" : "")}>{`comando ${id}`}</button>),
  agentEntityHref: () => "#",
  useAgendaChat: () => ({ chat: { ready: true, startNewConversation: () => {}, openConversation: vi.fn() }, signedOut: false }),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.show = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});
beforeEach(() => push.mockReset());
afterEach(cleanup);

function run(command: string, onThemeChange = vi.fn()) {
  render(<MobileNavigation userId="user-1" onThemeChange={onThemeChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Buscar e criar" }));
  fireEvent.click(screen.getByRole("button", { name: `comando ${command}`, hidden: true }));
}

test.each([
  ["resume", "/user-1/execucoes"],
  ["projects", "/user-1/projetos/p1"],
  ["providers", "/user-1/provedores"],
  ["connections", "/user-1/conexoes"],
  ["agents", "/user-1/agentes"],
  ["computer", "/user-1/computador"],
  ["vault", "/user-1/vault"],
  ["repositories", "/user-1/repositorios"],
  ["task", "/user-1/tarefas/nova"],
])("%s opens %s", (command, href) => {
  run(command);
  expect(push).toHaveBeenCalledWith(href);
});

test("the theme changes without leaving the chat", () => {
  const onThemeChange = vi.fn();
  run("theme", onThemeChange);
  expect(onThemeChange).toHaveBeenCalledWith("dark");
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Fechar chat com IA", hidden: true })).toHaveAttribute("aria-expanded", "true");
});
