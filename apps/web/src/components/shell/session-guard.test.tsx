import { render } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { SessionGuard } from "./session-guard";

const replace = vi.fn();
let session: { user: { userId: string } | null; ready: boolean; ended?: "expired" | "signed_out" };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/u1/tarefas",
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));

beforeEach(() => {
  replace.mockReset();
  session = { user: null, ready: true };
  window.history.replaceState(null, "", "/u1/tarefas?aba=1");
});

test("leads a visitor without a session to the login, remembering where they wanted to go", () => {
  render(<SessionGuard />);
  expect(replace).toHaveBeenCalledWith("/?next=%2Fu1%2Ftarefas%3Faba%3D1");
});

test("adds the notice when the session ended in the middle of use", () => {
  session = { user: null, ready: true, ended: "expired" };
  render(<SessionGuard />);
  expect(replace).toHaveBeenCalledWith("/?next=%2Fu1%2Ftarefas%3Faba%3D1&sessao=acabou");
});

test("leads to the plain login after the user signed out on purpose", () => {
  session = { user: null, ready: true, ended: "signed_out" };
  render(<SessionGuard />);
  expect(replace).toHaveBeenCalledWith("/");
});

test("does nothing while the session is unknown or valid", () => {
  session = { user: null, ready: false };
  const { rerender } = render(<SessionGuard />);
  session = { user: { userId: "u1" }, ready: true };
  rerender(<SessionGuard />);
  expect(replace).not.toHaveBeenCalled();
});
