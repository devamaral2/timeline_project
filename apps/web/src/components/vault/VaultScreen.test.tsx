import { VAULT_KEY_NAMES, type VaultDto, type VaultEntryDto, type VaultKeyDto, type VaultKeyName } from "@repo/contracts/vault";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/vault",
}));

const client = vi.hoisted(() => ({ listVaultKeys: vi.fn(), saveVaultKey: vi.fn(), deleteVaultKey: vi.fn() }));
vi.mock("@/lib/api/vault", async (original) => ({ ...(await original<object>()), ...client }));

const { VaultScreen } = await import("./VaultScreen");
const { VaultNotReadyError, VaultRateLimitError } = await import("@/lib/api/vault");

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "1111",
  status: "valid",
  checkFailed: false,
  savedAt: "2026-12-21T12:00:00.000Z",
  checkedAt: "2026-12-21T12:00:01.000Z",
  ...patch,
});

const emptyVault = (): VaultDto => ({
  ready: true,
  keys: VAULT_KEY_NAMES.map((name) => ({ name, current: null, candidate: null })),
});

function vaultWith(patch: Partial<Record<VaultKeyName, Partial<VaultEntryDto>>>): VaultDto {
  return {
    ready: true,
    keys: VAULT_KEY_NAMES.map((name) => ({ name, current: null, candidate: null, ...patch[name] })),
  };
}

const signedIn = { current: key({ lastFour: "1111" }), candidate: null } satisfies Partial<VaultEntryDto>;

beforeEach(() => {
  for (const fn of Object.values(client)) fn.mockReset();
  client.listVaultKeys.mockResolvedValue(emptyVault());
  client.saveVaultKey.mockResolvedValue({
    name: "openai",
    current: null,
    candidate: key({ lastFour: "abcd", status: "checking", checkedAt: null }),
  });
  client.deleteVaultKey.mockResolvedValue(undefined);
});

afterEach(() => {
  setReadOnly(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const region = (name: string) => screen.getByRole("region", { name });
const serviceRow = (service: string) => {
  const row = within(region("Serviços")).getByText(service, { selector: "span" }).closest("li");
  if (!row) throw new Error(`linha de ${service} não encontrada`);
  return row;
};
const announcement = () => within(region("Resumo do vault")).getByRole("status");

async function readyVault() {
  render(<VaultScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Serviços" });
}

function fill(service: string, value: string) {
  fireEvent.change(screen.getByLabelText(`Nova chave de ${service}`), { target: { value } });
}

function submit(service: string) {
  fireEvent.submit(screen.getByRole("form", { name: `Salvar chave de ${service}` }));
}

test("mostra um item por serviço do servidor, com campo próprio e o estado vazio", async () => {
  render(<VaultScreen userId="user-1" />);

  expect(screen.getByText("Carregando chaves…")).toBeInTheDocument();
  const list = await screen.findByRole("region", { name: "Serviços" });
  expect(screen.getByText("Você ainda não salvou nenhuma chave. Escolha um serviço abaixo para começar.")).toBeInTheDocument();
  expect(within(list).getAllByRole("listitem")).toHaveLength(VAULT_KEY_NAMES.length);
  expect(screen.getByLabelText("Nova chave de OpenAI")).toHaveAttribute("type", "password");
  expect(screen.getByRole("button", { name: "Salvar chave de OpenAI" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apagar chave de OpenAI" })).not.toBeInTheDocument();
});

test("mostra os 4 últimos caracteres, a situação e aceita nome de serviço novo sem rótulo fixo", async () => {
  const vault = vaultWith({ openai: { current: key({ lastFour: "abcd" }) }, github: { current: key({ status: "rejected", lastFour: "c3d4" }) } });
  vault.keys = [
    ...vault.keys,
    { name: "groq" as VaultKeyName, current: key({ lastFour: null }), candidate: null },
  ];
  client.listVaultKeys.mockResolvedValue(vault);

  await readyVault();

  const openai = serviceRow("OpenAI");
  expect(openai).toHaveTextContent("termina em abcd");
  expect(openai).toHaveTextContent("Em uso: Válida");
  expect(within(openai).getByRole("button", { name: "Trocar chave de OpenAI" })).toBeInTheDocument();
  expect(within(openai).getByRole("button", { name: "Apagar chave de OpenAI" })).toBeInTheDocument();

  const github = serviceRow("GitHub");
  expect(github).toHaveTextContent("Em uso: Recusada");
  expect(github).toHaveTextContent("O serviço passou a recusar esta chave.");

  const nova = serviceRow("groq");
  expect(nova).toHaveTextContent("chave curta (final não mostrado)");
  expect(nova).toHaveTextContent("Em uso: Válida");
});

test("visitante do link da agenda não vê as chaves nem chama o servidor", () => {
  setReadOnly(true);
  render(<VaultScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta vê as chaves do vault.")).toBeInTheDocument();
  expect(screen.queryByRole("form")).not.toBeInTheDocument();
  expect(client.listVaultKeys).not.toHaveBeenCalled();
});

test("erro de rede na lista tem texto próprio e deixa tentar de novo", async () => {
  client.listVaultKeys.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(<VaultScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor. Confira a internet e tente de novo.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("region", { name: "Serviços" })).toBeInTheDocument();
});

test.each([
  ["na leitura", () => client.listVaultKeys.mockRejectedValue(new ApiError(401, "x")), async () => undefined],
  [
    "ao salvar",
    () => client.saveVaultKey.mockRejectedValue(new ApiError(401, "x")),
    async () => {
      await screen.findByRole("region", { name: "Serviços" });
      fill("OpenAI", "sk-chave-0123456789");
      submit("OpenAI");
    },
  ],
])("sessão vencida %s tem texto próprio e leva a entrar de novo", async (_when, arrange, act_) => {
  arrange();
  render(<VaultScreen userId="user-1" />);
  await act_();

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão venceu. Entre de novo para ver as suas chaves.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("vault não pronto avisa e não deixa salvar", async () => {
  client.listVaultKeys.mockResolvedValue({ ...emptyVault(), ready: false });
  await readyVault();

  expect(screen.getByRole("alert")).toHaveTextContent("O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação.");
  expect(screen.getByLabelText("Nova chave de OpenAI")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Salvar chave de OpenAI" })).toBeDisabled();
});

test("salvar manda a chave, limpa o campo, não vaza o valor e a situação muda sozinha para válida", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
  const secret = "sk-chave-super-secreta-0123456789-abcd";
  client.saveVaultKey.mockResolvedValue({
    name: "openai",
    current: null,
    candidate: key({ lastFour: "abcd", status: "checking", checkedAt: null }),
  });
  client.listVaultKeys
    .mockResolvedValueOnce(emptyVault())
    .mockResolvedValue(vaultWith({ openai: { current: key({ lastFour: "abcd" }) } }));

  await readyVault();
  const input = screen.getByLabelText("Nova chave de OpenAI");
  fill("OpenAI", secret);
  submit("OpenAI");

  await waitFor(() => expect(client.saveVaultKey).toHaveBeenCalledWith("openai", secret));
  await waitFor(() => expect(input).toHaveValue(""));
  expect(await screen.findByText(/Nova chave: termina em abcd · Conferindo…/)).toBeInTheDocument();
  expect(announcement()).toHaveTextContent("Chave de OpenAI salva. Conferindo…");

  expect(window.location.href).not.toContain(secret);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(secret);
  expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(secret);
  expect(document.body.innerHTML).not.toContain(secret);

  // A próxima leitura da tela, sozinha, vê a conferência terminar.
  await waitFor(() => expect(client.listVaultKeys).toHaveBeenCalledTimes(2), { timeout: 2500 });
  expect(await screen.findByText("Em uso: Válida")).toBeInTheDocument();
  await waitFor(() => expect(announcement()).toHaveTextContent("OpenAI: chave válida, termina em abcd."));
});

test("trocar mostra a chave anterior valendo enquanto a nova confere; recusada, a anterior continua", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: signedIn }));
  const swapping = {
    name: "openai",
    current: key({ lastFour: "1111" }),
    candidate: key({ lastFour: "2222", status: "checking", checkedAt: null }),
  };
  const rejected = {
    name: "openai",
    current: key({ lastFour: "1111" }),
    candidate: key({ lastFour: "2222", status: "rejected" }),
  };
  client.saveVaultKey.mockResolvedValue(swapping);

  await readyVault();
  fill("OpenAI", "sk-chave-nova-0123456789-2222");
  submit("OpenAI");

  await waitFor(() => expect(client.saveVaultKey).toHaveBeenCalled());
  expect(await screen.findByText("termina em 1111")).toBeInTheDocument();
  expect(await screen.findByText("Em uso: Válida")).toBeInTheDocument();
  expect(await screen.findByText(/Nova chave: termina em 2222 · Conferindo…/)).toBeInTheDocument();
  expect(screen.getByText("A chave anterior continua valendo até a nova ser aceita.")).toBeInTheDocument();
  expect(announcement()).toHaveTextContent("Nova chave de OpenAI salva. Conferindo… A anterior continua valendo até ser aceita.");

  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: rejected as VaultEntryDto }));
  await waitFor(() => expect(client.listVaultKeys).toHaveBeenCalledTimes(2), { timeout: 2500 });

  expect(await screen.findByText(/Nova chave: termina em 2222 · Recusada/)).toBeInTheDocument();
  expect(screen.getByText("A chave nova foi recusada. A chave anterior continua valendo.")).toBeInTheDocument();
  expect(screen.getByText("termina em 1111")).toBeInTheDocument();
  expect(screen.getByText("Em uso: Válida")).toBeInTheDocument();
  await waitFor(() => expect(announcement()).toHaveTextContent("OpenAI: a chave nova foi recusada. A chave anterior continua valendo."));
});

test("o limite de gravação diz quanto esperar; falha de rede mantém o valor digitado", async () => {
  await readyVault();
  const input = screen.getByLabelText("Nova chave de OpenAI");
  fill("OpenAI", "sk-chave-0123456789");

  client.saveVaultKey.mockRejectedValueOnce(new VaultRateLimitError(1800));
  submit("OpenAI");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Você salvou chaves demais em pouco tempo. Espere 30 minutos e tente de novo."));
  expect(input).toHaveValue("sk-chave-0123456789");

  client.saveVaultKey.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  submit("OpenAI");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível salvar a chave. Confira a internet e tente de novo."));
  expect(input).toHaveValue("sk-chave-0123456789");
});

test("chave inválida é recusada antes de enviar e o 400 da API tem o mesmo texto", async () => {
  await readyVault();
  fill("OpenAI", "curta");
  submit("OpenAI");
  expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.");
  expect(client.saveVaultKey).not.toHaveBeenCalled();

  fill("OpenAI", "sk-chave-com-espaco 0123456789");
  client.saveVaultKey.mockRejectedValueOnce(new ApiRequestError("invalid_input", 400, "PUT", "/api/ai/vault/openai"));
  submit("OpenAI");
  await waitFor(() => expect(client.saveVaultKey).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos."));
});

test("503 ao salvar avisa que o vault não está pronto e que nada foi gravado", async () => {
  await readyVault();
  fill("OpenAI", "sk-chave-0123456789");
  client.saveVaultKey.mockRejectedValueOnce(new VaultNotReadyError());
  submit("OpenAI");

  await waitFor(() => expect(screen.getByText("O vault não está pronto neste servidor. Nada foi gravado.")).toBeInTheDocument());
  expect(screen.getByText(/O vault não está pronto neste servidor\. Não é possível salvar chaves agora/)).toBeInTheDocument();
  expect(screen.getByLabelText("Nova chave de OpenAI")).toBeDisabled();
});

test("apagar pede confirmação, com o foco em Cancelar, e a chave sai da lista", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: signedIn }));
  await readyVault();

  fireEvent.click(screen.getByRole("button", { name: "Apagar chave de OpenAI" }));
  expect(client.deleteVaultKey).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveAccessibleDescription(/deixa de ser usado nas próximas execuções/);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByRole("button", { name: "Apagar chave de OpenAI" })).toHaveFocus();

  fireEvent.click(screen.getByRole("button", { name: "Apagar chave de OpenAI" }));
  fireEvent.click(screen.getByRole("button", { name: "Apagar agora" }));

  await waitFor(() => expect(client.deleteVaultKey).toHaveBeenCalledWith("openai"));
  await waitFor(() => expect(announcement()).toHaveTextContent("Chave de OpenAI apagada"));
  await waitFor(() => expect(screen.queryByText("Em uso: Válida")).not.toBeInTheDocument());
  expect(screen.getByText("Você ainda não salvou nenhuma chave. Escolha um serviço abaixo para começar.")).toBeInTheDocument();
  expect(document.activeElement).not.toBe(document.body);
});

test("se apagar falhar, avisa que a chave continua salva", async () => {
  client.listVaultKeys.mockResolvedValue(vaultWith({ openai: signedIn }));
  client.deleteVaultKey.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await readyVault();

  fireEvent.click(screen.getByRole("button", { name: "Apagar chave de OpenAI" }));
  fireEvent.click(screen.getByRole("button", { name: "Apagar agora" }));

  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível apagar a chave. Ela continua salva: tente de novo."));
  expect(serviceRow("OpenAI")).toHaveTextContent("Em uso: Válida");
});

test("puxar para atualizar relê a lista", async () => {
  client.listVaultKeys.mockResolvedValueOnce(emptyVault()).mockResolvedValue(vaultWith({ openai: signedIn }));
  await readyVault();
  expect(screen.queryByText("Em uso: Válida")).not.toBeInTheDocument();

  await currentPullRefresh()?.();

  expect(await screen.findByText("Em uso: Válida")).toBeInTheDocument();
});
