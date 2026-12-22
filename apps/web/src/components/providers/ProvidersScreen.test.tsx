import type { DefaultModelDto, ProviderDto, ProvidersDto, RouterModelDto } from "@repo/contracts/providers";
import type { VaultEntryDto, VaultKeyDto } from "@repo/contracts/vault";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { ApiRequestError } from "@/lib/api/client-request";
import { VaultNotReadyError, VaultRateLimitError } from "@/lib/api/vault";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";
import { ProvidersScreen } from "./ProvidersScreen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/provedores",
}));

const client = vi.hoisted(() => ({
  listProviders: vi.fn(),
  getFreeUsage: vi.fn(),
  getDefaultModel: vi.fn(),
  setDefaultModel: vi.fn(),
  getRouterModel: vi.fn(),
  setRouterModel: vi.fn(),
  clearRouterModel: vi.fn(),
  saveVaultKey: vi.fn(),
  deleteVaultKey: vi.fn(),
}));
vi.mock("@/lib/api/providers", async (original) => ({ ...(await original<object>()), ...client }));
vi.mock("@/lib/api/vault", async (original) => ({
  ...(await original<object>()),
  saveVaultKey: client.saveVaultKey,
  deleteVaultKey: client.deleteVaultKey,
}));

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "1111",
  status: "valid",
  checkFailed: false,
  savedAt: "2026-12-21T12:00:00.000Z",
  checkedAt: "2026-12-21T12:00:01.000Z",
  ...patch,
});

const provider = (patch: Partial<ProviderDto> = {}): ProviderDto => ({
  id: "groq",
  name: "Groq",
  defaultModel: "openai/gpt-oss-20b",
  models: [
    { id: "openai/gpt-oss-20b", name: "GPT OSS 20B", efforts: ["low", "medium", "high"] },
    { id: "llama-3.3", name: "Llama 3.3", efforts: [] },
  ],
  connected: true,
  current: key({ lastFour: "gr01" }),
  candidate: null,
  ...patch,
});

const providers = (patch: Partial<Record<string, Partial<ProviderDto>>> = {}, extra: Partial<ProvidersDto> = {}): ProvidersDto => {
  const base: ProviderDto[] = [
    provider(),
    provider({
      id: "openai",
      name: "OpenAI",
      defaultModel: "gpt-6.2-sol",
      models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["high", "max"] }],
      connected: false,
      current: null,
    }),
    provider({
      id: "openrouter",
      name: "OpenRouter",
      defaultModel: "deepseek/deepseek-v4-flash",
      models: [{ id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", efforts: [] }],
      connected: true,
      current: key({ lastFour: "or01" }),
    }),
  ];
  return {
    published: true,
    ready: true,
    ...extra,
    providers: base.map((item) => ({ ...item, ...patch[item.id] })),
  };
};

const defaultModel = (patch: Partial<DefaultModelDto> = {}): DefaultModelDto => ({
  default: { provider: "openrouter", model: "deepseek/deepseek-v4-flash", effort: "medium" },
  status: "ready",
  ...patch,
});

const routerModel = (patch: Partial<RouterModelDto> = {}): RouterModelDto => ({
  model: null,
  status: "app",
  providers: ["openrouter"],
  ...patch,
});

beforeEach(() => {
  for (const fn of Object.values(client)) fn.mockReset();
  client.listProviders.mockResolvedValue(providers());
  client.getFreeUsage.mockResolvedValue({ status: "off" });
  client.getDefaultModel.mockResolvedValue(defaultModel());
  client.getRouterModel.mockResolvedValue(routerModel());
  client.saveVaultKey.mockResolvedValue({
    name: "openai",
    current: null,
    candidate: key({ lastFour: "2222", status: "checking", checkedAt: null }),
  } satisfies VaultEntryDto);
  client.deleteVaultKey.mockResolvedValue(undefined);
  client.setRouterModel.mockResolvedValue(
    routerModel({ model: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, status: "ready" }),
  );
  client.clearRouterModel.mockResolvedValue(routerModel());
});

afterEach(() => {
  setReadOnly(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const region = (name: string) => screen.getByRole("region", { name });
const providerRow = (id: string) => {
  const row = document.querySelector(`li[data-provider="${id}"]`);
  if (!row) throw new Error(`linha de ${id} não encontrada`);
  return row as HTMLElement;
};
const announcement = () => within(region("Resumo dos provedores")).getByRole("status");

async function readyScreen() {
  render(<ProvidersScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Provedores" });
}

function fillKey(providerName: string, value: string) {
  fireEvent.change(screen.getByLabelText(`Nova chave de ${providerName}`), { target: { value } });
}

function submitKey(providerName: string) {
  fireEvent.submit(screen.getByRole("form", { name: `Salvar chave de ${providerName}` }));
}

test("mostra carregando, o padrão, o roteador e os provedores com busca", async () => {
  render(<ProvidersScreen userId="user-1" />);
  expect(screen.getByText("Carregando provedores…")).toBeInTheDocument();

  await screen.findByRole("region", { name: "Provedores" });
  expect(within(region("Modelo padrão")).getByText("Em uso: DeepSeek V4 Flash (OpenRouter)")).toBeInTheDocument();
  expect(within(region("Roteador")).getByText("Usando o modelo do app.")).toBeInTheDocument();
  expect(within(region("Provedores")).getAllByRole("listitem")).toHaveLength(3);
  expect(screen.getByLabelText("Buscar provedor")).toBeInTheDocument();
});

test("a busca filtra provedores e modelos, e avisa quando não acha nenhum", async () => {
  await readyScreen();
  const list = region("Provedores");

  fireEvent.change(screen.getByLabelText("Buscar provedor"), { target: { value: "gpt-6.2" } });
  expect(within(list).getAllByRole("listitem").map((item) => item.getAttribute("data-provider"))).toEqual(["openai"]);

  fireEvent.change(screen.getByLabelText("Buscar provedor"), { target: { value: "openrouter" } });
  expect(within(list).getAllByRole("listitem").map((item) => item.getAttribute("data-provider"))).toEqual(["openrouter"]);

  fireEvent.change(screen.getByLabelText("Buscar provedor"), { target: { value: "nao existe" } });
  expect(within(list).getByText("Nenhum provedor encontrado para “nao existe”.")).toBeInTheDocument();
});

test("visitante do link da agenda não vê os provedores nem chama o servidor", () => {
  setReadOnly(true);
  render(<ProvidersScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta liga provedores e escolhe o modelo padrão.")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Provedores" })).not.toBeInTheDocument();
  expect(client.listProviders).not.toHaveBeenCalled();
});

test("erro de rede na lista tem texto próprio e deixa tentar de novo", async () => {
  client.listProviders.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(<ProvidersScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor. Confira a internet e tente de novo.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("region", { name: "Provedores" })).toBeInTheDocument();
});

test("sessão vencida na leitura tem texto próprio e leva a entrar de novo", async () => {
  client.listProviders.mockRejectedValue(new ApiError(401, "x"));
  render(<ProvidersScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão venceu. Entre de novo para ver os seus provedores.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("catálogo vazio e catálogo ainda não publicado têm textos próprios", async () => {
  client.listProviders.mockResolvedValueOnce({ published: true, ready: true, providers: [] });
  const { unmount } = render(<ProvidersScreen userId="user-1" />);
  expect(await screen.findByText("Nenhum provedor disponível neste servidor.")).toBeInTheDocument();
  expect(screen.getByText("Ligue um provedor para escolher o modelo padrão.")).toBeInTheDocument();
  unmount();

  client.listProviders.mockResolvedValueOnce({ published: false, ready: true, providers: [] });
  render(<ProvidersScreen userId="user-1" />);
  expect(await screen.findByText("O catálogo de provedores ainda não foi publicado neste servidor. Tente de novo em instantes.")).toBeInTheDocument();
});

test("vault não pronto avisa e não deixa salvar chaves", async () => {
  client.listProviders.mockResolvedValue(providers({}, { ready: false }));
  await readyScreen();

  expect(screen.getByRole("alert")).toHaveTextContent(
    "O vault não está pronto neste servidor. Não é possível salvar chaves agora; fale com quem cuida da instalação.",
  );
  expect(screen.getByLabelText("Nova chave de OpenAI")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Salvar chave de OpenAI" })).toBeDisabled();
});

test("mostra a situação de cada chave, incluindo a recusada e sem resposta", async () => {
  client.listProviders.mockResolvedValue(
    providers({
      openai: {
        connected: false,
        current: key({ status: "rejected", lastFour: "ab12" }),
        candidate: key({ status: "checking", lastFour: "cd34", checkFailed: true }),
      },
      openrouter: { current: key({ lastFour: null }) },
    }),
  );
  await readyScreen();

  const openai = providerRow("openai");
  expect(openai).toHaveTextContent("termina em ab12");
  expect(openai).toHaveTextContent("Em uso: Recusada");
  expect(openai).toHaveTextContent("O serviço passou a recusar esta chave.");
  expect(openai).toHaveTextContent("Nova chave: termina em cd34 · Sem resposta do serviço");
  expect(openai).toHaveTextContent("O serviço não respondeu à chave nova. A chave anterior continua valendo; salve de novo para tentar outra vez.");

  const openrouter = providerRow("openrouter");
  expect(openrouter).toHaveTextContent("chave curta (final não mostrado)");
  expect(openrouter).toHaveTextContent("Em uso: Válida");
});

test("salvar manda a chave, limpa o campo, não vaza o valor e a conferência termina sozinha", async () => {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
  const secret = "sk-chave-super-secreta-0123456789-2222";
  client.listProviders
    .mockResolvedValueOnce(providers())
    .mockResolvedValue(
      providers({
        openai: { connected: true, current: key({ lastFour: "2222" }), candidate: null },
      }),
    );

  await readyScreen();
  const openai = providerRow("openai");
  const input = within(openai).getByLabelText("Nova chave de OpenAI");
  fillKey("OpenAI", secret);
  submitKey("OpenAI");

  await waitFor(() => expect(client.saveVaultKey).toHaveBeenCalledWith("openai", secret));
  await waitFor(() => expect(input).toHaveValue(""));
  expect(openai).toHaveTextContent("Nova chave: termina em 2222 · Conferindo…");
  expect(announcement()).toHaveTextContent("Chave de OpenAI salva. Conferindo…");
  expect(window.location.href).not.toContain(secret);
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(secret);
  expect(JSON.stringify(logs.map((spy) => spy.mock.calls))).not.toContain(secret);
  expect(document.body.innerHTML).not.toContain(secret);

  await waitFor(() => expect(client.listProviders).toHaveBeenCalledTimes(2), { timeout: 2500 });
  expect(await within(providerRow("openai")).findByText("Em uso: Válida")).toBeInTheDocument();
  await waitFor(() => expect(announcement()).toHaveTextContent("OpenAI: chave válida, termina em 2222."));
  expect(within(region("Modelo padrão")).getByRole("option", { name: "GPT-6.2 Sol" })).toBeInTheDocument();
});

test("a chave digitada segue as regras do Vault: obrigatória, tamanho e ASCII sem espaços", async () => {
  await readyScreen();

  submitKey("OpenAI");
  expect(await screen.findByRole("alert")).toHaveTextContent("Digite a chave de OpenAI.");
  expect(client.saveVaultKey).not.toHaveBeenCalled();

  fillKey("OpenAI", "curta");
  submitKey("OpenAI");
  expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.");
  expect(client.saveVaultKey).not.toHaveBeenCalled();

  fillKey("OpenAI", "sk-chave-com-espaco 0123456789");
  submitKey("OpenAI");
  expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.");
  expect(client.saveVaultKey).not.toHaveBeenCalled();

  fillKey("OpenAI", "sk-chave-com-acentuação-0123456789");
  submitKey("OpenAI");
  expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos.");
  expect(client.saveVaultKey).not.toHaveBeenCalled();
});

test("limite de gravação, 400 e 503 têm cada um o seu aviso; falha de rede mantém o valor", async () => {
  await readyScreen();
  const input = screen.getByLabelText("Nova chave de OpenAI");
  fillKey("OpenAI", "sk-chave-0123456789");

  client.saveVaultKey.mockRejectedValueOnce(new VaultRateLimitError(1800));
  submitKey("OpenAI");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Você salvou chaves demais em pouco tempo. Espere 30 minutos e tente de novo."));
  expect(input).toHaveValue("sk-chave-0123456789");

  client.saveVaultKey.mockRejectedValueOnce(new ApiRequestError("invalid_input", 400, "PUT", "/api/ai/vault/openai"));
  submitKey("OpenAI");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("A chave precisa ter de 8 a 4096 caracteres, sem espaços nem acentos."));

  client.saveVaultKey.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  submitKey("OpenAI");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível salvar a chave. Confira a internet e tente de novo."));
  expect(input).toHaveValue("sk-chave-0123456789");

  client.saveVaultKey.mockRejectedValueOnce(new VaultNotReadyError());
  submitKey("OpenAI");
  await waitFor(() => expect(screen.getByText("O vault não está pronto neste servidor. Nada foi gravado.")).toBeInTheDocument());
  expect(input).toBeDisabled();
});

test("sessão vencida ao salvar mostra o aviso e leva a entrar de novo", async () => {
  await readyScreen();
  fillKey("OpenAI", "sk-chave-0123456789");
  client.saveVaultKey.mockRejectedValueOnce(new ApiError(401, "x"));
  submitKey("OpenAI");

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão venceu. Entre de novo para ver os seus provedores.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("apagar pede confirmação, com o foco em Cancelar, e o padrão sem chave aparece marcado com o que fazer", async () => {
  await readyScreen();
  expect(within(region("Modelo padrão")).getByText("Em uso: DeepSeek V4 Flash (OpenRouter)")).toBeInTheDocument();

  client.listProviders.mockResolvedValue(
    providers({ openrouter: { connected: false, current: null, candidate: null } }),
  );
  client.getDefaultModel.mockResolvedValue(
    defaultModel({ default: { provider: "openrouter", model: "deepseek/deepseek-v4-flash", effort: "medium" }, status: "missing_key" }),
  );

  const openrouter = providerRow("openrouter");
  fireEvent.click(within(openrouter).getByRole("button", { name: "Apagar chave de OpenRouter" }));
  expect(client.deleteVaultKey).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveAccessibleDescription(/deixa de ser usado nas próximas execuções/);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(within(openrouter).getByRole("button", { name: "Apagar chave de OpenRouter" })).toHaveFocus();

  fireEvent.click(within(openrouter).getByRole("button", { name: "Apagar chave de OpenRouter" }));
  fireEvent.click(screen.getByRole("button", { name: "Apagar agora" }));

  await waitFor(() => expect(client.deleteVaultKey).toHaveBeenCalledWith("openrouter"));
  await waitFor(() => expect(announcement()).toHaveTextContent("Chave de OpenRouter apagada"));
  const defaultRegion = region("Modelo padrão");
  expect(within(defaultRegion).getByText("Sem chave")).toBeInTheDocument();
  expect(
    within(defaultRegion).getByText(
      "Falta a chave do provedor OpenRouter para o modelo DeepSeek V4 Flash. Salve a chave dele abaixo ou escolha outro modelo padrão.",
    ),
  ).toBeInTheDocument();
  expect(within(providerRow("openrouter")).queryByText("Em uso: Válida")).not.toBeInTheDocument();
  expect(document.activeElement).not.toBe(document.body);
});

test("se apagar falhar, avisa que a chave continua salva", async () => {
  await readyScreen();
  const openrouter = providerRow("openrouter");
  client.deleteVaultKey.mockRejectedValueOnce(new TypeError("Failed to fetch"));

  fireEvent.click(within(openrouter).getByRole("button", { name: "Apagar chave de OpenRouter" }));
  fireEvent.click(screen.getByRole("button", { name: "Apagar agora" }));

  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível apagar a chave. Ela continua salva: tente de novo."));
  expect(providerRow("openrouter")).toHaveTextContent("Em uso: Válida");
});

test("a lista de modelos do padrão só oferece provedores ligados e o esforço só aparece quando o modelo tem", async () => {
  await readyScreen();
  const select = screen.getByLabelText("Escolher o modelo padrão");
  const options = within(select).getAllByRole("option").map((option) => option.textContent);
  expect(options).toContain("GPT OSS 20B");
  expect(options).toContain("DeepSeek V4 Flash");
  expect(options).not.toContain("GPT-6.2 Sol");

  fireEvent.change(select, { target: { value: "groq::openai/gpt-oss-20b" } });
  expect(screen.getByLabelText("Esforço")).toHaveValue("medium");
  expect(within(screen.getByLabelText("Esforço")).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Baixo",
    "Médio",
    "Alto",
  ]);

  fireEvent.change(select, { target: { value: "groq::llama-3.3" } });
  expect(screen.queryByLabelText("Esforço")).not.toBeInTheDocument();
});

test("escolher o padrão e o esforço grava na API e mostra o novo padrão", async () => {
  await readyScreen();
  const next = defaultModel({ default: { provider: "groq", model: "openai/gpt-oss-20b", effort: "high" } });
  client.setDefaultModel.mockResolvedValue(next);

  fireEvent.change(screen.getByLabelText("Escolher o modelo padrão"), { target: { value: "groq::openai/gpt-oss-20b" } });
  fireEvent.change(screen.getByLabelText("Esforço"), { target: { value: "high" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar modelo padrão" }));

  await waitFor(() => expect(client.setDefaultModel).toHaveBeenCalledWith({ provider: "groq", model: "openai/gpt-oss-20b", effort: "high" }));
  expect(announcement()).toHaveTextContent("Modelo padrão salvo: GPT OSS 20B (Groq).");
  expect(within(region("Modelo padrão")).getByText("Em uso: GPT OSS 20B (Groq) · esforço alto")).toBeInTheDocument();
});

test.each([
  [
    "missing_key",
    defaultModel({ default: { provider: "openai", model: "gpt-6.2-sol", effort: "high" }, status: "missing_key" }),
    "Falta a chave do provedor OpenAI para o modelo GPT-6.2 Sol. Salve a chave dele abaixo ou escolha outro modelo padrão.",
    "Sem chave",
  ],
  [
    "retired",
    defaultModel({ default: { provider: "groq", model: "velho", effort: "high" }, status: "retired" }),
    "O modelo velho (Groq) não está mais disponível. Escolha outro modelo padrão abaixo.",
    "Aposentado",
  ],
])("padrão %s aparece marcado, com o que fazer", async (_status, dto, message, badge) => {
  client.getDefaultModel.mockResolvedValue(dto);
  await readyScreen();

  const section = region("Modelo padrão");
  expect(within(section).getByRole("alert")).toHaveTextContent(message);
  expect(within(section).getByText(badge)).toBeInTheDocument();
});

test("o roteador só oferece modelos ligados e permitidos, grava e volta ao modelo do app", async () => {
  await readyScreen();
  const select = screen.getByLabelText("Modelo do roteador");
  const options = within(select).getAllByRole("option").map((option) => option.textContent);
  expect(options).toEqual(["Escolha um modelo do OpenRouter", "DeepSeek V4 Flash"]);
  expect(screen.queryByLabelText("Esforço")).not.toBeInTheDocument();

  fireEvent.change(select, { target: { value: "openrouter::deepseek/deepseek-v4-flash" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar modelo do roteador" }));

  await waitFor(() => expect(client.setRouterModel).toHaveBeenCalledWith({ provider: "openrouter", model: "deepseek/deepseek-v4-flash" }));
  expect(announcement()).toHaveTextContent("Modelo do roteador salvo: DeepSeek V4 Flash.");
  expect(within(region("Roteador")).getByText("Usando: DeepSeek V4 Flash (OpenRouter).")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Usar o modelo do app" }));
  await waitFor(() => expect(client.clearRouterModel).toHaveBeenCalled());
  expect(announcement()).toHaveTextContent("Roteador usando o modelo do app.");
  expect(within(region("Roteador")).getByText("Usando o modelo do app.")).toBeInTheDocument();
});

test.each([
  [
    "missing_key",
    routerModel({ model: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, status: "missing_key" }),
    "Falta a chave do OpenRouter para o modelo do roteador. Salve a chave dele abaixo ou escolha “Usar o modelo do app”.",
    "Sem chave",
  ],
  [
    "refused",
    routerModel({ model: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, status: "refused" }),
    "O OpenRouter recusou a sua chave para o modelo do roteador. Salve outra abaixo ou escolha “Usar o modelo do app”.",
    "Chave recusada",
  ],
])("roteador %s aparece destacado, com o que fazer e o botão do modelo do app", async (_status, dto, message, badge) => {
  client.getRouterModel.mockResolvedValue(dto);
  await readyScreen();

  const section = region("Roteador");
  expect(within(section).getByRole("alert")).toHaveTextContent(message);
  expect(within(section).getByText(badge)).toBeInTheDocument();
  expect(within(section).getByRole("button", { name: "Usar o modelo do app" })).toBeInTheDocument();
});

test("sem o OpenRouter ligado o roteador explica e ainda deixa voltar ao modelo do app", async () => {
  client.listProviders.mockResolvedValue(
    providers({ openrouter: { connected: false, current: null, candidate: null } }),
  );
  client.getRouterModel.mockResolvedValue(
    routerModel({ model: { provider: "openrouter", model: "deepseek/deepseek-v4-flash" }, status: "missing_key" }),
  );
  await readyScreen();

  const section = region("Roteador");
  expect(within(section).getByText("Ligue o OpenRouter para escolher um modelo para o roteador.")).toBeInTheDocument();
  expect(within(section).queryByLabelText("Modelo do roteador")).not.toBeInTheDocument();
  fireEvent.click(within(section).getByRole("button", { name: "Usar o modelo do app" }));
  await waitFor(() => expect(client.clearRouterModel).toHaveBeenCalled());
});

test("puxar para atualizar relê todos os dados", async () => {
  await readyScreen();
  const next = providers({
    openai: { connected: true, current: key({ lastFour: "9999" }) },
  });
  client.listProviders.mockResolvedValue(next);

  await currentPullRefresh()?.();

  expect(await within(providerRow("openai")).findByText("Em uso: Válida")).toBeInTheDocument();
  expect(client.listProviders).toHaveBeenCalledTimes(2);
  expect(client.getDefaultModel).toHaveBeenCalledTimes(2);
  expect(client.getRouterModel).toHaveBeenCalledTimes(2);
});

/** Segura a releitura em voo: quem chama só a resolve depois de gravar. */
function holdReload() {
  const stale = providers();
  const held = Promise.withResolvers<ProvidersDto>();
  client.listProviders.mockReturnValueOnce(held.promise);
  const done = currentPullRefresh()?.();
  return async () => {
    held.resolve(stale);
    await done;
  };
}

test("uma releitura começada antes de gravar não desfaz na tela o que acabou de ser salvo", async () => {
  await readyScreen();
  client.setDefaultModel.mockResolvedValue(defaultModel({ default: { provider: "groq", model: "openai/gpt-oss-20b", effort: "high" } }));

  const releaseBeforeDefault = holdReload();
  fireEvent.change(screen.getByLabelText("Escolher o modelo padrão"), { target: { value: "groq::openai/gpt-oss-20b" } });
  fireEvent.change(screen.getByLabelText("Esforço"), { target: { value: "high" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar modelo padrão" }));
  await waitFor(() => expect(announcement()).toHaveTextContent("Modelo padrão salvo"));
  await act(releaseBeforeDefault);
  expect(within(region("Modelo padrão")).getByText("Em uso: GPT OSS 20B (Groq) · esforço alto")).toBeInTheDocument();

  const releaseBeforeRouter = holdReload();
  fireEvent.change(screen.getByLabelText("Modelo do roteador"), { target: { value: "openrouter::deepseek/deepseek-v4-flash" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar modelo do roteador" }));
  await waitFor(() => expect(announcement()).toHaveTextContent("Modelo do roteador salvo"));
  await act(releaseBeforeRouter);
  expect(within(region("Roteador")).getByText("Usando: DeepSeek V4 Flash (OpenRouter).")).toBeInTheDocument();

  const releaseBeforeKey = holdReload();
  fillKey("OpenAI", "sk-chave-0123456789-2222");
  submitKey("OpenAI");
  await waitFor(() => expect(announcement()).toHaveTextContent("Chave de OpenAI salva"));
  await act(releaseBeforeKey);
  expect(providerRow("openai")).toHaveTextContent("Nova chave: termina em 2222 · Conferindo…");
});

describe("o uso grátis (#493)", () => {
  const MODEL = "~deepseek/deepseek-flash-latest";
  const limited = (used: number, limit = 10) => ({ status: "limited", model: MODEL, used, limit, remaining: Math.max(0, limit - used) }) as const;

  test("sem o uso grátis neste ambiente a tela não ganha seção nenhuma", async () => {
    await readyScreen();
    expect(screen.queryByRole("region", { name: "Uso grátis" })).not.toBeInTheDocument();
  });

  test("mostra quantos pedidos grátis já usou e quantos restam, e que o que sobrar segue no seletor", async () => {
    client.getFreeUsage.mockResolvedValue(limited(3));
    await readyScreen();

    const free = region("Uso grátis");
    expect(within(free).getByText("Você usou 3 de 10 pedidos grátis. Restam 7.")).toBeInTheDocument();
    expect(within(free).getByText("Grátis")).toBeInTheDocument();
    expect(within(free).getByRole("progressbar", { name: "Pedidos grátis usados" })).toHaveAttribute("aria-valuenow", "3");
    expect(within(free).getByRole("progressbar", { name: "Pedidos grátis usados" })).toHaveAttribute("aria-valuemax", "10");
    expect(within(free).getByText(/mesmo com a sua chave salva/)).toBeInTheDocument();
    expect(within(free).queryByRole("button", { name: "Ligar um provedor" })).not.toBeInTheDocument();
  });

  test("acabou o total: o aviso explica e leva à lista de provedores", async () => {
    client.getFreeUsage.mockResolvedValue(limited(10));
    await readyScreen();

    const free = region("Uso grátis");
    expect(within(free).getByRole("alert")).toHaveTextContent("Você usou os seus 10 pedidos grátis. Salve a chave de um provedor abaixo para continuar.");
    expect(within(free).getByText("Esgotado")).toBeInTheDocument();
    fireEvent.click(within(free).getByRole("button", { name: "Ligar um provedor" }));
    await waitFor(() => expect(document.activeElement).toContainElement(region("Provedores")));
  });

  test("o administrador vê que não tem limite", async () => {
    client.getFreeUsage.mockResolvedValue({ status: "unlimited", model: MODEL });
    await readyScreen();

    const free = region("Uso grátis");
    expect(within(free).getByText("Sem limite")).toBeInTheDocument();
    expect(within(free).getByText(/não tem limite de pedidos/)).toBeInTheDocument();
    expect(within(free).queryByRole("progressbar")).not.toBeInTheDocument();
  });

  test("a falha de ler o uso grátis não derruba a tela dos provedores", async () => {
    client.getFreeUsage.mockRejectedValue(new TypeError("Failed to fetch"));
    await readyScreen();

    expect(screen.queryByRole("region", { name: "Uso grátis" })).not.toBeInTheDocument();
    expect(within(region("Provedores")).getAllByRole("listitem")).toHaveLength(3);
  });
});
