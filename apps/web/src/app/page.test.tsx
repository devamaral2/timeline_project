import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import TimelinePage from "./page";

const replace = vi.fn();
let session: { user: { userId: string } | null; ready: boolean } = { user: null, ready: true };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

vi.mock("@/lib/session/use-session", () => ({
  useSessionState: () => session,
}));

vi.mock("@/components/auth/LoginForm", () => ({
  LoginForm: () => <form aria-label="Entrar" />,
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  replace.mockReset();
  session = { user: null, ready: true };
});

test("shows the login form when no user is authenticated", () => {
  render(<TimelinePage />);

  expect(screen.getByRole("form", { name: "Entrar" })).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
});

test("shows nothing while the session is still being resolved", () => {
  session = { user: null, ready: false };

  render(<TimelinePage />);

  expect(screen.queryByRole("form", { name: "Entrar" })).toBeNull();
});

test("redirects to the user's timeline once authenticated", () => {
  session = { user: { userId: "user-42" }, ready: true };

  render(<TimelinePage />);

  expect(replace).toHaveBeenCalledWith("/user-42");
});

test("returns to the route the user wanted before the login", () => {
  window.history.replaceState(null, "", "/?next=%2Fuser-42%2Ftarefas");
  session = { user: { userId: "user-42" }, ready: true };

  render(<TimelinePage />);

  expect(replace).toHaveBeenCalledWith("/user-42/tarefas");
});

test("ignores a destination outside the user's own routes", () => {
  window.history.replaceState(null, "", "/?next=%2F%2Fexample.com");
  session = { user: { userId: "user-42" }, ready: true };

  render(<TimelinePage />);

  expect(replace).toHaveBeenCalledWith("/user-42");
});

test("tells the user that the session ended", async () => {
  window.history.replaceState(null, "", "/?next=%2Fuser-42&sessao=acabou");

  render(<TimelinePage />);

  expect(await screen.findByRole("status")).toHaveTextContent("Sua sessão acabou. Entre de novo para continuar.");
});

test("says nothing about a session when the visitor simply arrives", () => {
  render(<TimelinePage />);

  expect(screen.queryByRole("status")).toBeNull();
});
