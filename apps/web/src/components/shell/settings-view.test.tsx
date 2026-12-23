import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SettingsView } from "./settings-view";

const session = vi.hoisted(() => ({ readOnly: false }));
vi.mock("@/lib/session/use-session", () => ({
  signOut: vi.fn(),
  useCurrentUser: () => ({ userId: "user-1", readOnly: session.readOnly }),
}));

vi.mock("./share-link-setting", () => ({
  ShareLinkSetting: () => null,
}));

afterEach(() => {
  session.readOnly = false;
  cleanup();
});

test("clicar em Conexões aponta para a rota do usuário e fecha o painel via onNavigate", () => {
  const onNavigate = vi.fn();

  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} onNavigate={onNavigate} />);

  const link = screen.getByRole("link", { name: /Conexões/ });
  expect(link).toHaveAttribute("href", "/user-1/conexoes");

  fireEvent.click(link);
  expect(onNavigate).toHaveBeenCalledTimes(1);
});

test("Computador aponta para a tela do computador de quem entrou e fecha o painel", () => {
  const onNavigate = vi.fn();

  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} onNavigate={onNavigate} />);

  const link = screen.getByRole("link", { name: /Computador/ });
  expect(link).toHaveAttribute("href", "/user-1/computador");
  fireEvent.click(link);
  expect(onNavigate).toHaveBeenCalledTimes(1);
});

test("Chaves de acesso aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Chaves de acesso/ })).toHaveAttribute("href", "/user-1/chaves-de-acesso");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Chaves de acesso/ })).not.toBeInTheDocument();
});

test("Vault aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Vault/ })).toHaveAttribute("href", "/user-1/vault");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Vault/ })).not.toBeInTheDocument();
});

test("Modelos e agentes aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Modelos e agentes/ })).toHaveAttribute("href", "/user-1/modelos-e-agentes");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Modelos e agentes/ })).not.toBeInTheDocument();
});
