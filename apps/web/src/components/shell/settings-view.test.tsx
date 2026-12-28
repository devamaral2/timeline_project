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

test("a tela de chaves de acesso não está mais no menu", () => {
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Chaves de acesso/ })).not.toBeInTheDocument();
});

test("Agentes aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Agentes/ })).toHaveAttribute("href", "/user-1/agentes");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Agentes/ })).not.toBeInTheDocument();
});

test("Vault aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Vault/ })).toHaveAttribute("href", "/user-1/vault");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Vault/ })).not.toBeInTheDocument();
});

test("Abrir pasta aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Abrir pasta/ })).toHaveAttribute("href", "/user-1/pastas");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Abrir pasta/ })).not.toBeInTheDocument();
});

test("Repositórios aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Repositórios/ })).toHaveAttribute("href", "/user-1/repositorios");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Repositórios/ })).not.toBeInTheDocument();
});

test("Provedores aponta para a tela do usuário, e quem veio pelo link da agenda não a vê", () => {
  const { unmount } = render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.getByRole("link", { name: /Provedores/ })).toHaveAttribute("href", "/user-1/provedores");

  unmount();
  session.readOnly = true;
  render(<SettingsView theme="dark" onThemeChange={vi.fn()} onSignedOut={vi.fn()} />);
  expect(screen.queryByRole("link", { name: /Provedores/ })).not.toBeInTheDocument();
});
