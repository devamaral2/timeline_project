import { VAULT_KEY_NAMES, type VaultDto, type VaultEntryDto, type VaultKeyDto, type VaultKeyName } from "@repo/contracts/vault";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";
import { providerFixture } from "@/test/fake-api/providers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/vault",
}));

const client = vi.hoisted(() => ({ listVaultKeys: vi.fn(), deleteVaultKey: vi.fn(), listProviders: vi.fn(), listCustomProviders: vi.fn() }));
vi.mock("@/lib/api/vault", async (original) => ({ ...(await original<object>()), listVaultKeys: client.listVaultKeys, deleteVaultKey: client.deleteVaultKey }));
vi.mock("@/lib/agent-chat/model-selection-store", async (original) => ({ ...(await original<object>()), loadModelOptions: vi.fn(async () => undefined) }));
vi.mock("@/lib/api/providers", async (original) => ({ ...(await original<object>()), listProviders: client.listProviders }));
vi.mock("@/lib/api/custom-providers", () => ({ listCustomProviders: client.listCustomProviders }));

const { VaultScreen } = await import("./VaultScreen");

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "1111",
  status: "valid",
  checkFailed: false,
  savedAt: "2026-12-21T12:00:00.000Z",
  checkedAt: "2026-12-21T12:00:01.000Z",
  ...patch,
});

function vaultWith(patch: Partial<Record<VaultKeyName, Partial<VaultEntryDto>>> = {}): VaultDto {
  return { ready: true, keys: VAULT_KEY_NAMES.map((name) => ({ name, current: null, candidate: null, ...patch[name] })) };
}

beforeEach(() => {
  client.listVaultKeys.mockReset().mockResolvedValue(vaultWith());
  client.deleteVaultKey.mockReset().mockResolvedValue(undefined);
  client.listProviders.mockReset().mockResolvedValue({ ready: true, published: true, providers: [] });
  client.listCustomProviders.mockReset().mockResolvedValue({ ready: true, providers: [] });
});
afterEach(() => setReadOnly(false));

const saved = () => screen.findByRole("region", { name: /Chaves salvas/ });
const rowOf = async (service: string) => within(await saved()).getByText(service, { selector: "span" }).closest("li")!;
const announcement = () => within(screen.getByRole("region", { name: "Resumo do vault" })).getByRole("status");

test("mostra só as chaves salvas, das ferramentas e dos provedores, com o final e a situação, sem campo de salvar", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({
    openai: { current: key({ lastFour: "abcd" }) },
    github: { current: key({ status: "rejected", lastFour: "c3d4" }) },
  }));
  client.listProviders.mockResolvedValue({ ready: true, published: true, providers: [providerFixture("groq", "Groq", { current: key({ lastFour: null }) }), providerFixture("xai", "xAI")] });
  render(<VaultScreen userId="user-1" />);

  expect(screen.getByText("Carregando chaves…")).toBeInTheDocument();
  expect(within(await saved()).getAllByRole("listitem")).toHaveLength(3);
  expect(await rowOf("OpenAI")).toHaveTextContent("termina em abcd");
  expect(await rowOf("OpenAI")).toHaveTextContent("Em uso: Válida");
  expect(await rowOf("GitHub")).toHaveTextContent("Em uso: Recusada");
  expect(await rowOf("GitHub")).toHaveTextContent("Salve outra em Provedores");
  expect(await rowOf("Groq")).toHaveTextContent("chave curta (final não mostrado)");
  expect(document.querySelector("input, form")).toBeNull();
  expect(screen.getByRole("link", { name: "Abrir Provedores" })).toHaveAttribute("href", "/user-1/provedores");
});

test("a chave do Composio tem o logo dele e, recusada, manda salvar outra em Conexões", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ composio: { current: key({ status: "rejected" }) } }));
  render(<VaultScreen userId="user-1" />);

  const row = await rowOf("Composio");
  expect(row).toHaveTextContent("Salve outra em Conexões");
  expect(row.querySelector('[data-mark="composio"]')).not.toBeNull();
  expect(screen.getByRole("link", { name: "Abrir Conexões" })).toHaveAttribute("href", "/user-1/conexoes");
});

test("a chave de um provedor que a pessoa adicionou aparece com o nome dele e, recusada, leva a Conexões", async () => {
  client.listCustomProviders.mockResolvedValue({
    ready: true,
    providers: [{ id: "custom-1", name: "Exemplo Models", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer", name: "Glimmer" }], connected: false, current: key({ status: "rejected" }), candidate: null }],
  });
  render(<VaultScreen userId="user-1" />);

  expect(await rowOf("Exemplo Models")).toHaveTextContent("Salve outra em Conexões");
  expect(screen.queryByText("custom-1")).toBeNull();
});

test("remove uma chave depois da confirmação; cancelar não apaga nada", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ composio: { current: key() }, openai: { current: key() } }));
  render(<VaultScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Remover a chave do Composio" }));
  fireEvent.click(within(screen.getByRole("alertdialog", { name: "Remover a chave do Composio?" })).getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(client.deleteVaultKey).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Remover a chave do Composio" }));
  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: { current: key() } }));
  fireEvent.click(screen.getByRole("button", { name: "Remover a chave" }));

  await waitFor(() => expect(within(screen.getByRole("region", { name: /Chaves salvas/ })).getAllByRole("listitem")).toHaveLength(1));
  expect(client.deleteVaultKey).toHaveBeenCalledWith("composio");
  expect(announcement()).toHaveTextContent("Chave do Composio removida.");
});

test("a remoção que falhou mantém a chave e o diz na confirmação", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: { current: key() } }));
  client.deleteVaultKey.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<VaultScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Remover a chave da OpenAI" }));
  fireEvent.click(screen.getByRole("button", { name: "Remover a chave" }));

  expect(await screen.findByText("Não foi possível remover a chave. Ela continua salva: tente de novo.")).toBeInTheDocument();
  expect(await rowOf("OpenAI")).toBeInTheDocument();
});

test("sem nenhuma chave diz isso e leva a Provedores", async () => {
  render(<VaultScreen userId="user-1" />);

  expect(await screen.findByText("Você ainda não salvou nenhuma chave.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir Provedores" })).toBeInTheDocument();
});

test("visitante do link da agenda não vê as chaves nem chama o servidor", () => {
  setReadOnly(true);
  const view = render(<VaultScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta vê as chaves do vault.")).toBeInTheDocument();
  expect(client.listVaultKeys).not.toHaveBeenCalled();
  expect(client.listProviders).not.toHaveBeenCalled();
  view.unmount();
});

test("erro de rede tem texto próprio e deixa tentar de novo", async () => {
  client.listVaultKeys.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(<VaultScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor. Confira a internet e tente de novo.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await saved()).toBeInTheDocument();
});

test("sessão vencida tem texto próprio e leva a entrar de novo", async () => {
  client.listVaultKeys.mockRejectedValue(new ApiError(401, "x"));
  render(<VaultScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão venceu. Entre de novo para ver as suas chaves.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("a chave que confere é relida sozinha e a recusa é anunciada; a anterior continua valendo", async () => {
  const current = key({ lastFour: "1111" });
  client.listVaultKeys
    .mockResolvedValueOnce(vaultWith({ openai: { current, candidate: key({ lastFour: "2222", status: "checking", checkedAt: null }) } }))
    .mockResolvedValue(vaultWith({ openai: { current, candidate: key({ lastFour: "2222", status: "rejected" }) } }));
  render(<VaultScreen userId="user-1" />);

  expect(await screen.findByText(/Nova chave: termina em 2222 · Conferindo…/)).toBeInTheDocument();
  expect(screen.getByText("A chave anterior continua valendo até a nova ser aceita.")).toBeInTheDocument();
  expect(await screen.findByText(/Nova chave: termina em 2222 · Recusada/, {}, { timeout: 2500 })).toBeInTheDocument();
  expect(screen.getByText("A chave nova foi recusada. A chave anterior continua valendo.")).toBeInTheDocument();
  await waitFor(() => expect(announcement()).toHaveTextContent("OpenAI: a chave nova foi recusada. A chave anterior continua valendo."));
});

test("puxar para atualizar relê a lista", async () => {
  client.listVaultKeys.mockResolvedValueOnce(vaultWith()).mockResolvedValue(vaultWith({ openai: { current: key() } }));
  render(<VaultScreen userId="user-1" />);
  await screen.findByText("Você ainda não salvou nenhuma chave.");

  await currentPullRefresh()?.();

  expect(await screen.findByText("Em uso: Válida")).toBeInTheDocument();
});
