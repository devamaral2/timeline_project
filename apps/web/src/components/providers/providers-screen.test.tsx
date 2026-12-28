import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { MachineDto, ModelOptionsDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetModelSelectionStore } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { setReadOnly } from "@/lib/session/read-only-store";
import { type FakeApi, type FakeResult, createFakeApi } from "@/test/fake-api";
import { machineFixture, machineModelFixture, machinesArea } from "@/test/fake-api/machines";
import { ollamaModelsArea } from "@/test/fake-api/ollama-models";
import { providerFixture, providerKeyFixture, providersArea, type ProvidersSeed, settleKey } from "@/test/fake-api/providers";
import { CLAUDE_CODE_PROVIDER, modelOptionsFixture, PROVIDERS_FIXTURE, requestsArea } from "@/test/fake-api/requests";
import { ProvidersScreen } from "./providers-screen";

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;
/** O código que o web pede para instalar o programa dos modelos. */
const pairing = vi.fn(async () => ({ code: "codigo", expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), gateway: "https://api.example.com" }));

const CATALOG = [
  providerFixture("anthropic", "Anthropic"), providerFixture("google", "Google"), providerFixture("groq", "Groq"),
  providerFixture("openai", "OpenAI"), providerFixture("opencode-go", "OpenCode Go"), providerFixture("opencode", "OpenCode Zen"),
  providerFixture("openrouter", "OpenRouter"), providerFixture("xai", "xAI"),
];

const withKey = (id: string, patch = providerKeyFixture()) =>
  CATALOG.map((provider) => (provider.id === id ? { ...provider, connected: patch.status === "valid", current: patch } : provider));

interface Open {
  seed?: ProvidersSeed;
  modelOptions?: ModelOptionsDto;
  /** Os computadores da pessoa; sem eles, a lista vem vazia. */
  machines?: MachineDto[];
  model?: "on" | "off";
  /** Troca a resposta de uma chamada; `undefined` deixa a API falsa responder. */
  answer?: (method: string, path: string) => FakeResult | "offline" | undefined;
}

async function open({ seed, modelOptions, machines = [], model = "on", answer }: Open = {}) {
  api = createFakeApi({
    areas: [
      requestsArea({ model, ...(modelOptions ? { modelOptions } : {}) }),
      providersArea({ providers: CATALOG, ...seed }),
      machinesArea(machines),
      ollamaModelsArea(),
    ],
  });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/session/local-models-pairing") return pairing();
    const other = answer?.(init?.method ?? "GET", path);
    if (other === "offline") throw new TypeError("offline");
    if (other) throw new ApiError(other.status, "recusado", other.code);
    return api.authedFetch(path, init);
  });
  const view = render(<ProvidersScreen userId="user-1" />);
  await screen.findByRole("heading", { level: 1, name: "Provedores" });
  return view;
}

beforeEach(() => {
  net.authedFetch.mockReset();
  resetModelSelectionStore();
});
afterEach(() => {
  setReadOnly(false);
  vi.useRealTimers();
});

type ListName = "Ligados" | "Para ligar" | "Ferramentas dos agentes" | "Resultados";
const list = (name: ListName) => screen.getByRole("list", { name });
/** O nome do serviço de cada linha de uma seção. */
const services = (name: ListName) =>
  [...list(name).querySelectorAll<HTMLElement>(":scope > li > button")].map((button) => button.dataset.service);
const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string) => screen.getByLabelText(name, { selector: "input" });
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const notice = () => screen.getByRole("status").textContent;
const writes = () => api.calls.filter((call) => call.method !== "GET");

/** A conferência da chave é relida de tempos em tempos. */
async function answers(id: string, outcome: "valid" | "rejected" | "no_answer") {
  // A releitura periódica só é marcada depois de a tela desenhar a chave conferindo.
  await act(async () => {});
  settleKey(api.store, id, outcome);
  await act(() => vi.advanceTimersByTimeAsync(1100));
}

const KEY = "sk-teste-0000-abcd";

/** Os que estão para ligar sem nada salvo: os modelos do computador na frente, depois todos os serviços. */
const EVERY = ["computer-models", "anthropic", "opencode", "openrouter", "groq", "openai", "xai", "google"];

test("mostra os ligados, todos os serviços para ligar e as ferramentas dos agentes, sem agentes nem modelo escolhido", async () => {
  await open({ seed: { providers: withKey("anthropic"), tools: { exa: providerKeyFixture({ lastFour: "e8a1" }) } } });

  expect(services("Ligados")).toEqual(["anthropic", "exa"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Chave que termina em 4f2a");
  expect(services("Para ligar")).toEqual(EVERY.filter((id) => id !== "anthropic"));
  expect(services("Ferramentas dos agentes")).toEqual(["firecrawl", "github", "ai-memory"]);
  // O Composio não é um provedor: a chave dele fica em Conexões.
  expect(document.querySelector('[data-service="composio"]')).toBeNull();
  expect(screen.queryByRole("link", { name: /^Agentes/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Trocar/ })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Voltar" })).toHaveAttribute("href", "/user-1");
});

test("o Claude do computador que roda o app liga a Anthropic, mesmo sem app de computador nem chave", async () => {
  await open({ modelOptions: modelOptionsFixture({ providers: [...PROVIDERS_FIXTURE, CLAUDE_CODE_PROVIDER] }) });

  expect(services("Ligados")).toEqual(["anthropic"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Claude (local)");
  press(/^Anthropic/);
  const way = row("Anthropic").closest("li")!;
  expect(way).toHaveTextContent("Com a sua conta, no computador que roda este app");
  expect(within(way).getByText("Pronto")).toBeInTheDocument();
  // A chave de API continua podendo ser salva ao lado.
  expect(field("Chave da Anthropic")).toBeEnabled();
});

test("a chave de uma ferramenta dos agentes é salva na mesma página", async () => {
  await open();
  press(/^Exa/);
  expect(screen.getByText("Um código que a Exa dá para os seus agentes usarem o serviço.")).toBeInTheDocument();
  type(field("Chave da Exa"), KEY);
  press("Salvar a chave da Exa");

  await screen.findByText("Conferindo...");
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/vault/exa", body: { value: KEY } })]);
});

test("cada serviço abre só com as formas de ligar que funcionam, um de cada vez", async () => {
  await open({ machines: [machineFixture()] });

  expect(services("Ligados")).toEqual(["anthropic"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Claude (local)");
  press(/^Anthropic/);
  const anthropic = row("Anthropic").closest("li")!;
  expect(anthropic).toHaveTextContent("No mesa-linux, conectado agora");
  expect(anthropic).toHaveTextContent("Pronto");
  expect(within(anthropic).getByLabelText("Chave da Anthropic")).toBeEnabled();

  press(/^OpenCode/);
  expect(row("Anthropic")).toHaveAttribute("aria-expanded", "false");
  const opencode = row("OpenCode").closest("li")!;
  expect(opencode).toHaveTextContent("Plano OpenCode Go");
  expect(opencode).toHaveTextContent("Cole a chave da assinatura");
  expect(opencode).toHaveTextContent("Você paga pelo uso");

  press(/^OpenAI/);
  const openai = row("OpenAI").closest("li")!;
  expect(within(openai).getAllByRole("listitem")).toHaveLength(1);
  expect(within(openai).queryByText(/Codex|ChatGPT|Entrar com|OpenCode \(local\)|no computador/)).not.toBeInTheDocument();
});

test("colar uma chave: confere, liga, mostra só os quatro últimos e não a guarda em lugar nenhum", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  press(/^OpenAI/);

  const input = field("Chave da OpenAI");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "off");
  expect(screen.getByText("Um código que a OpenAI dá para você usar o serviço e pagar pelo uso.")).toBeInTheDocument();
  type(input, "curta");
  expect(screen.getByRole("button", { name: "Salvar a chave da OpenAI" })).toBeDisabled();
  type(input, `  ${KEY}  `);
  press("Salvar a chave da OpenAI");
  expect(screen.getByText("Salvando...")).toBeDisabled();

  expect(await screen.findByText("Conferindo...")).toBeDisabled();
  expect(input).toHaveValue("");
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/vault/openai", body: { value: KEY } })]);
  // Enquanto confere, a linha fica onde estava.
  expect(services("Para ligar")).toContain("openai");

  await answers("openai", "valid");
  await waitFor(() => expect(services("Ligados")).toEqual(["openai"]));
  expect(notice()).toBe("OpenAI ligada.");
  // O campo segue ali, vazio, para trocar a chave.
  expect(field("Nova chave da OpenAI")).toHaveValue("");
  await waitFor(() => expect(row("OpenAI")).toHaveFocus());
  expect(row("OpenAI")).toHaveAccessibleName("OpenAI Chave que termina em abcd");
  expect(row("OpenAI").closest("li")).toHaveTextContent("Termina em abcd");
  expect(document.body.innerHTML).not.toContain(KEY);
});

test("a chave recusada diz isso ao lado do campo, e a sem resposta pede para colar de novo", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  press(/^Google/);
  const input = field("Chave do Google");
  type(input, KEY);
  press("Salvar a chave do Google");
  await screen.findByText("Conferindo...");

  await answers("google", "no_answer");
  await waitFor(() => expect(input).toHaveAccessibleDescription(/O serviço não respondeu\. Cole a chave de novo para tentar outra vez\./));
  expect(notice()).toBe("Google: o serviço não respondeu.");

  type(input, KEY);
  expect(input).not.toHaveAttribute("aria-invalid");
  press("Salvar a chave do Google");
  await screen.findByText("Conferindo...");
  await answers("google", "rejected");
  await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
  expect(input).toHaveAccessibleDescription(/O serviço recusou esta chave\. Cole outra\./);
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(notice()).toBe("Google: chave recusada.");

  press(/^Google/);
  await waitFor(() => expect(services("Ligados")).toEqual(["google"]));
  expect(row("Google")).toHaveAccessibleName("Google Chave recusada");
});

test.each([
  ["sem rede", "offline", "Não foi possível salvar a chave. Confira a internet e tente de novo."],
  ["com o limite de gravações", { status: 429, code: "rate_limited" }, /Você salvou chaves demais em pouco tempo\./],
  ["sem o vault", { status: 503, code: "vault_not_ready" }, "Não dá para salvar chaves agora, e nada foi gravado. Avise quem administra o app."],
] as const)("salvar %s diz por quê e mantém o que foi digitado", async (_case, response, text) => {
  await open({ answer: (method) => (method === "PUT" ? response : undefined) });
  press(/^OpenAI/);
  type(field("Chave da OpenAI"), KEY);
  press("Salvar a chave da OpenAI");

  expect(await screen.findByText(text, { selector: "[role=alert]:not([class*=warning])" })).toBeInTheDocument();
  expect(field("Chave da OpenAI")).toHaveValue(KEY);
  expect(field("Chave da OpenAI")).toHaveAttribute("aria-invalid", "true");
});

test("fechar a linha, sair da página e Escape descartam o que foi digitado", async () => {
  await open();
  press(/^OpenAI/);
  type(field("Chave da OpenAI"), KEY);
  press(/^OpenAI/);
  expect(screen.queryByLabelText("Chave da OpenAI")).not.toBeInTheDocument();

  press(/^OpenAI/);
  expect(field("Chave da OpenAI")).toHaveValue("");
  type(field("Chave da OpenAI"), KEY);
  act(() => void window.dispatchEvent(new Event("pagehide")));
  expect(field("Chave da OpenAI")).toHaveValue("");

  type(field("Chave da OpenAI"), KEY);
  fireEvent.keyDown(field("Chave da OpenAI"), { key: "Escape" });
  expect(field("Chave da OpenAI")).toHaveValue("");
  expect(writes()).toEqual([]);
});

test("remover pede confirmação, com o foco em Cancelar, e devolve o foco", async () => {
  await open({ seed: { providers: withKey("groq") } });
  press(/^Groq/);
  press("Remover a chave da Groq");

  const dialog = screen.getByRole("alertdialog", { name: /^Remover a chave da Groq\?/ });
  expect(within(dialog).getByRole("button", { name: "Cancelar" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Tab" });
  expect(within(dialog).getByRole("button", { name: "Remover a chave" })).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Remover a chave da Groq" })).toHaveFocus());
  expect(writes()).toEqual([]);

  press("Remover a chave da Groq");
  press("Remover a chave");
  await waitFor(() => expect(screen.queryByRole("list", { name: "Ligados" })).not.toBeInTheDocument());
  expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", pathname: "/api/ai/vault/groq" })]);
  expect(notice()).toBe("Chave da Groq removida.");
  expect(services("Para ligar")).toEqual(EVERY);
  await waitFor(() => expect(row("Groq")).toHaveFocus());
});

test("a remoção que falha mantém a chave e a confirmação aberta", async () => {
  await open({ seed: { providers: withKey("groq") }, answer: (method) => (method === "DELETE" ? { status: 500, code: "internal" } : undefined) });
  press(/^Groq/);
  press("Remover a chave da Groq");
  press("Remover a chave");

  expect(await screen.findByText("Não foi possível remover a chave. Ela continua salva: tente de novo.")).toBeInTheDocument();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(services("Ligados")).toEqual(["groq"]);
});

test("a busca troca a página pelos resultados, abre o único e limpa com Escape", async () => {
  await open({ seed: { providers: withKey("openrouter") } });
  const search = screen.getByRole("searchbox", { name: "Buscar serviço" });

  type(search, "open");
  expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  // O melhor vem primeiro no código; o CSS o desenha junto do campo.
  expect(services("Resultados")).toEqual(["openrouter", "opencode", "openai"]);
  fireEvent.keyDown(search, { key: "Enter" });
  expect(row("OpenRouter")).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(row("OpenRouter")).toHaveFocus());

  type(search, "gem");
  expect(screen.getByText("Nenhum serviço com esse nome.")).toBeInTheDocument();
  type(search, "goo");
  expect(row("Google")).toHaveAttribute("aria-expanded", "true");
  fireEvent.keyDown(search, { key: "Escape" });
  expect(search).toHaveValue("");
  expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();

  type(search, "xai");
  press("Limpar a busca");
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
});

test("falha ao ler mostra o aviso com nova tentativa, e a sessão vencida leva a entrar de novo", async () => {
  let failing: FakeResult | "offline" | undefined = "offline";
  api = createFakeApi({ areas: [requestsArea({ model: "off" }), providersArea({ providers: CATALOG }), machinesArea()] });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/ai/providers" && failing === "offline") throw new TypeError("offline");
    if (path === "/api/ai/providers" && typeof failing === "object") throw new ApiError(failing.status, "recusado");
    return api.authedFetch(path, init);
  });
  const view = render(<ProvidersScreen userId="user-1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor.");
  failing = undefined;
  press("Tentar de novo");
  await screen.findByRole("heading", { level: 1, name: "Provedores" });
  view.unmount();

  failing = { status: 401 };
  render(<ProvidersScreen userId="user-1" />);
  expect(await screen.findByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("quem veio pelo link da agenda vê só o aviso, sem busca nem pedidos ao servidor", () => {
  setReadOnly(true);
  const view = render(<ProvidersScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta liga serviços.")).toBeInTheDocument();
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(net.authedFetch).not.toHaveBeenCalled();
  // Sai antes de o `afterEach` desligar o modo visitante.
  view.unmount();
});

test("sem o vault pronto, não dá para colar chave", async () => {
  await open({ seed: { ready: false } });

  expect(screen.getByRole("alert")).toHaveTextContent("Não dá para salvar chaves agora. Avise quem administra o app.");
  press(/^OpenAI/);
  expect(field("Chave da OpenAI")).toBeDisabled();
});

// --- Os computadores da pessoa (ticket #526) ------------------------------------------------------------------------------

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const notebook = machineFixture({
  id: "00000000-0000-4000-8000-000000000002",
  name: "notebook",
  programs: [
    { program: "claude", state: "signed_out", version: "2.1.88" },
    { program: "opencode", state: "ready", version: "2.6.3" },
    { program: "codex", state: "missing", version: null },
  ],
});
const wayOf = (service: string, text: RegExp) => within(row(service).closest("li")!).getByText(text);

test("sem nenhum computador a página diz como ligar um e nenhum serviço mostra programa local", async () => {
  await open();

  const section = screen.getByRole("region", { name: "Computadores" });
  expect(section).toHaveTextContent("Nenhum computador por aqui. Adicione este, para rodar modelos nele");
  expect(within(section).queryByRole("list")).not.toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Ligados" })).not.toBeInTheDocument();
  press(/^Anthropic/);
  expect(row("Anthropic").closest("li")).not.toHaveTextContent("(local)");
});

test("enquanto lê os computadores a seção diz que carrega, e a página já funciona", async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  api = createFakeApi({ areas: [requestsArea({ model: "off" }), providersArea({ providers: CATALOG }), machinesArea([machineFixture()])] });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/ai/machines") await gate;
    return api.authedFetch(path, init);
  });
  render(<ProvidersScreen userId="user-1" />);
  await screen.findByRole("heading", { level: 1, name: "Provedores" });

  const section = screen.getByRole("region", { name: "Computadores" });
  expect(section).toHaveTextContent("Carregando os computadores...");
  expect(screen.queryByRole("list", { name: "Ligados" })).not.toBeInTheDocument();

  release();
  expect(await within(section).findByText("mesa-linux")).toBeInTheDocument();
  expect(services("Ligados")).toEqual(["anthropic"]);
});

test("o computador ligado com o Claude pronto liga a Anthropic, com o nome dele e o selo Pronto", async () => {
  await open({ machines: [machineFixture()] });

  expect(services("Ligados")).toEqual(["anthropic"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Claude (local)");
  press(/^Anthropic/);
  const way = row("Anthropic").closest("li")!;
  expect(way).toHaveTextContent("Claude (local)");
  expect(way).toHaveTextContent("No mesa-linux, conectado agora");
  expect(within(way).getByText("Pronto")).toBeInTheDocument();
  expect(way).not.toHaveTextContent("claude auth login");
});

test("o programa sem conta mostra o comando oficial de entrar, com o botão de copiar", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  await open({ machines: [notebook] });

  // OpenCode está pronto no notebook; o Claude, sem conta; o Codex, fora.
  expect(services("Ligados")).toEqual(["opencode"]);
  press(/^Anthropic/);
  const anthropic = row("Anthropic").closest("li")!;
  expect(anthropic).toHaveTextContent("No notebook, entre na conta pelo terminal");
  expect(within(anthropic).getByText("claude auth login")).toBeInTheDocument();
  fireEvent.click(within(anthropic).getByRole("button", { name: "Copiar o comando claude auth login" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("claude auth login"));
  expect(await within(anthropic).findByText("Copiado")).toBeInTheDocument();

  press(/^OpenAI/);
  const openai = row("OpenAI").closest("li")!;
  expect(openai).toHaveTextContent("Não instalado no notebook");
  expect(openai).not.toHaveTextContent("codex login");
  press(/^OpenCode/);
  expect(wayOf("OpenCode", /No notebook, conectado agora/)).toBeInTheDocument();
});

test("o comando do Codex sem conta é o oficial dele", async () => {
  await open({ machines: [machineFixture({ programs: [{ program: "codex", state: "signed_out", version: "0.180.0" }] })] });

  press(/^OpenAI/);
  expect(within(row("OpenAI").closest("li")!).getByText("codex login")).toBeInTheDocument();
});

test("o computador desligado não liga serviço nenhum e diz desde quando não dá sinal", async () => {
  await open({ machines: [machineFixture({ online: false, lastSeenAt: ago(2) })] });

  expect(screen.queryByRole("list", { name: "Ligados" })).not.toBeInTheDocument();
  press(/^Anthropic/);
  expect(row("Anthropic").closest("li")).toHaveTextContent("No mesa-linux, desligado, visto há 2 h");
  const section = screen.getByRole("region", { name: "Computadores" });
  expect(section).toHaveTextContent("mesa-linux");
  expect(section).toHaveTextContent("Desligado, visto há 2 h");
  expect(section).not.toHaveTextContent("Ligado");
});

test("a lista dos computadores mostra sistema, versão do app e a situação de cada programa", async () => {
  await open({ machines: [machineFixture(), notebook] });

  const section = screen.getByRole("region", { name: "Computadores" });
  const items = within(within(section).getByRole("list", { name: "Computadores" })).getAllByRole("listitem", { name: "" })
    .filter((item) => item.hasAttribute("data-machine"));
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent("mesa-linux");
  expect(items[0]).toHaveTextContent("Ligado");
  expect(items[0]).toHaveTextContent("Linux, App 0.4.2");
  expect(items[0]).toHaveTextContent("Claude: pronto");
  expect(items[1]).toHaveTextContent("Claude: sem conta");
  expect(items[1]).toHaveTextContent("OpenCode: pronto");
  expect(items[1]).toHaveTextContent("Codex: não instalado");
});

test("não deu para ler os computadores: só a seção mostra o erro, com nova tentativa, e o resto da página funciona", async () => {
  let failing = true;
  await open({ answer: (method, path) => (failing && method === "GET" && path === "/api/ai/machines" ? "offline" : undefined) });

  const section = await screen.findByRole("region", { name: "Computadores" });
  expect(await within(section).findByRole("alert")).toHaveTextContent("Não foi possível ler os computadores.");
  expect(screen.getByRole("heading", { level: 1, name: "Provedores" })).toBeInTheDocument();
  expect(services("Para ligar")).toEqual(EVERY);

  failing = false;
  fireEvent.click(within(section).getByRole("button", { name: "Tentar de novo" }));
  expect(await within(section).findByText(/Nenhum computador por aqui/)).toBeInTheDocument();
});

test("remover um computador pede confirmação, avisa que ele volta se o app seguir aberto e só então apaga", async () => {
  await open({ machines: [machineFixture(), notebook] });

  press("Remover o computador mesa-linux");
  const dialog = screen.getByRole("alertdialog", { name: "Remover mesa-linux da lista?" });
  expect(dialog).toHaveTextContent("volta à lista no próximo sinal");
  expect(writes()).toEqual([]);
  expect(within(dialog).getByRole("button", { name: "Cancelar" })).toHaveFocus();

  fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(writes()).toEqual([]);

  press("Remover o computador mesa-linux");
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remover o computador" }));

  await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000001" })]));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  const section = screen.getByRole("region", { name: "Computadores" });
  expect(section).not.toHaveTextContent("mesa-linux");
  expect(section).toHaveTextContent("notebook");
  expect(notice()).toBe("mesa-linux saiu da lista.");
  expect(services("Ligados")).toEqual(["opencode"]);
});

test("se a remoção falha, o computador continua na lista e o aviso fica na confirmação", async () => {
  await open({
    machines: [machineFixture()],
    answer: (method) => (method === "DELETE" ? "offline" : undefined),
  });

  press("Remover o computador mesa-linux");
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remover o computador" }));

  expect(await within(screen.getByRole("alertdialog")).findByRole("alert")).toHaveTextContent("Não foi possível remover o computador. Ele continua na lista");
  expect(screen.getByRole("region", { name: "Computadores" })).toHaveTextContent("mesa-linux");
});

test("buscar um serviço esconde a lista dos computadores, e o programa local entra na busca", async () => {
  await open({ machines: [machineFixture()] });

  fireEvent.change(screen.getByRole("searchbox", { name: "Buscar serviço" }), { target: { value: "claude" } });

  expect(services("Resultados")).toEqual(["anthropic"]);
  expect(screen.queryByRole("region", { name: "Computadores" })).not.toBeInTheDocument();
});


/** Os modelos que o computador relatou: o de baixar, o que baixa, o pronto e o que não cabe. */
const GEMMA = { id: "gemma-4-e4b", name: "Gemma 4 E4B", company: "Google", companyId: "google", bytes: 4_600_000_000 };
const catalog = () => [
  machineModelFixture(),
  machineModelFixture({ ...GEMMA }),
  machineModelFixture({ id: "qwen", name: "Qwen3.5-9B", company: "Alibaba", companyId: "qwen", bytes: 5_700_000_000, state: "ready" }),
  machineModelFixture({ id: "gpt-oss-20b", name: "gpt-oss-20b", company: "OpenAI", companyId: "openai", bytes: 12_100_000_000, ramGb: 16, fit: "slow" }),
  machineModelFixture({ id: "enorme", name: "Modelo enorme", company: "Acme", companyId: "acme", bytes: 19_400_000_000, fit: "no" }),
];
const models = (name = "mesa-linux") => within(screen.getByRole("list", { name: `Modelos no ${name}` }));
const computerRow = () => screen.getByRole("button", { name: /^Modelos no computador/ });
const openComputerRow = () => fireEvent.click(computerRow());

const machinesInStore = () => api.store.table<{ id: string; machines: MachineDto[] }>("machines").get("machines")!.machines;
const COMMAND = `curl -fsSL ${window.location.origin}/local-models/install.sh | sh -s -- ${window.location.origin} https://api.example.com codigo`;

test("sem computador, a linha lista os sugeridos com descrição, disco e RAM, e Baixar instala o programa e depois baixa sozinho", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();

  expect(services("Para ligar")).toContain("computer-models");
  expect(computerRow()).toHaveAccessibleName("Modelos no computador Baixe e rode no seu computador");
  press(/^Modelos no computador/);
  expect(screen.getByText(/Na primeira vez, o Candeia instala nele um programa pequeno/)).toBeInTheDocument();
  const list = within(screen.getByRole("list", { name: "Modelos para baixar" }));
  expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Bonsai 2 9BConversa e tarefas gerais.2,6 GB no disco, 8 GB de RAM recomendadosBaixar",
    "Bonsai 2 4BO mais leve da lista.1,2 GB no disco, 8 GB de RAM recomendadosBaixar",
  ]);

  press("Baixar o Bonsai 2 4B, 1,2 GB");
  const dialog = screen.getByRole("dialog", { name: "Rodar modelos neste computador" });
  expect(await within(dialog).findByText(COMMAND)).toBeInTheDocument();
  expect(dialog).toHaveTextContent("Por enquanto, só em Linux de 64 bits.");
  expect(dialog).toHaveTextContent("O comando serve uma vez, por 15 minutos.");
  expect(dialog).toHaveTextContent("O download do Bonsai 2 4B começa sozinho quando o computador entrar.");
  expect(dialog).not.toHaveTextContent("Se ele já está na lista");
  expect(writes()).toEqual([]);

  // O programa entrou na conta e relatou os modelos.
  machinesInStore().push(machineFixture({ name: "oficina (modelos)", models: [machineModelFixture({ id: "bonsai-2-4b", name: "Bonsai 2 4B" })] }));
  await act(() => vi.advanceTimersByTimeAsync(2100));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000001/models/bonsai-2-4b/request", body: { action: "download" } })]);
  expect(await models("oficina (modelos)").findByText(/^Pedido enviado/)).toBeInTheDocument();
});

test("a janela de instalar fecha com Esc, e o comando que venceu ou falhou se gera de novo", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  openComputerRow();

  pairing.mockRejectedValueOnce(new TypeError("offline"));
  press("Instalar neste computador");
  const dialog = () => screen.getByRole("dialog");
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Não foi possível gerar o comando.");
  fireEvent.click(within(dialog()).getByRole("button", { name: "Gerar outro comando" }));
  expect(await within(dialog()).findByText(COMMAND)).toBeInTheDocument();

  await act(() => vi.advanceTimersByTimeAsync(15 * 60_000));
  expect(within(dialog()).queryByText(COMMAND)).not.toBeInTheDocument();
  expect(dialog()).toHaveTextContent("O comando venceu.");

  fireEvent.keyDown(dialog(), { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Instalar neste computador" })).toHaveFocus());
});

test("um computador que já estava ligado não fecha a janela de adicionar outro", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ machines: [machineFixture({ models: [machineModelFixture()] })] });

  press("Adicionar este computador");
  await within(screen.getByRole("dialog")).findByText(COMMAND);
  await act(() => vi.advanceTimersByTimeAsync(4100));
  // Instalar de novo no que ja estava la nao muda a lista: a janela diz quando fechar.
  expect(screen.getByRole("dialog")).toHaveTextContent('Se ele já está na lista, feche esta janela quando o terminal disser "Pronto".');

  machinesInStore().push(machineFixture({ id: "00000000-0000-4000-8000-000000000009", name: "outro", models: [machineModelFixture()] }));
  await act(() => vi.advanceTimersByTimeAsync(2100));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(notice()).toBe("outro entrou na sua conta.");
  expect(writes()).toEqual([]);
});

test("excluir um modelo pronto pede confirmação, diz quanto libera e só então pede ao computador", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });
  openComputerRow();

  press("Excluir o Qwen3.5-9B");
  const dialog = screen.getByRole("alertdialog", { name: "Excluir o Qwen3.5-9B?" });
  expect(dialog).toHaveTextContent("Libera 5,7 GB no disco do mesa-linux.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  expect(writes()).toEqual([]);

  press("Excluir o Qwen3.5-9B");
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Excluir o modelo" }));
  expect(await models().findByText("Pedido para excluir enviado. O computador o lê em até 1 minuto.")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000001/models/qwen/request", body: { action: "delete" } })]);
  expect(notice()).toBe("Pedido enviado: excluir o Qwen3.5-9B.");
});

const ollamaField = () => screen.getByRole("searchbox", { name: "Procurar outros modelos no Ollama" });
const searchOllama = async (words: string) => {
  type(ollamaField(), words);
  return within(await screen.findByRole("list", { name: "Modelos do Ollama" }));
};

test("procurar no Ollama por palavra mostra as famílias, as versões com disco e RAM, e baixa a escolhida", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });
  openComputerRow();

  type(ollamaField(), "q");
  expect(screen.getByRole("list", { name: "Modelos no mesa-linux" })).toBeInTheDocument();
  const found = await searchOllama("qwen");
  expect(screen.queryByRole("list", { name: "Modelos no mesa-linux" })).not.toBeInTheDocument();
  expect(found.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "qwen3Qwen3 is the latest generation of large language models.Versões 4b, 8b. 32 mi downloads", "ana/qwen-pt912 downloads",
  ]);

  fireEvent.click(found.getByRole("button", { name: /^qwen3/ }));
  const versions = within(await screen.findByRole("list", { name: "Versões do qwen3" }));
  expect(versions.getAllByRole("listitem")).toHaveLength(6);
  press("Mostrar as outras 2 versões");
  expect(versions.getAllByRole("listitem")).toHaveLength(8);
  expect(versions.getAllByRole("listitem")[1]).toHaveTextContent("5,2 GB no disco, 12 GB de RAM recomendados");
  press("Baixar o qwen3 8b, 5,2 GB");

  expect(await versions.findByText("Pedido enviado. O computador o lê em até 1 minuto.")).toBeInTheDocument();
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000001/models/ollama~qwen3~8b/request", body: { action: "download" } })]);
  expect(versions.queryByRole("button", { name: "Baixar o qwen3 8b, 5,2 GB" })).not.toBeInTheDocument();

  press("Limpar a busca no Ollama");
  expect(models().getByText("qwen3 8b")).toBeInTheDocument();
});

test("a busca no Ollama sem resultado, sem versão e sem resposta diz o que houve", async () => {
  let down = false;
  await open({ answer: (_method, path) => (down && path.startsWith("/api/ai/ollama-models?") ? { status: 503, code: "ollama_unavailable" } : undefined) });
  openComputerRow();

  type(ollamaField(), "zzz");
  expect(await screen.findByText("O Ollama não tem modelo com essas palavras.")).toBeInTheDocument();
  const found = await searchOllama("ana");
  fireEvent.click(found.getByRole("button", { name: /^ana/ }));
  expect(await screen.findByText("Este modelo não tem versão que rode no computador.")).toBeInTheDocument();
  down = true;
  type(ollamaField(), "qwen");
  expect(await screen.findByRole("alert")).toHaveTextContent("A busca no Ollama não respondeu. Tente de novo em instantes.");
});

test("com dois computadores ligados a pessoa escolhe em qual baixar; sem nenhum, baixar instala o programa", async () => {
  const laptop = machineFixture({ id: "00000000-0000-4000-8000-000000000002", name: "notebook", models: [machineModelFixture()] });
  const { unmount } = await open({ machines: [machineFixture({ models: [machineModelFixture()] }), laptop] });
  openComputerRow();
  const openVersions = async () => fireEvent.click((await searchOllama("qwen")).getByRole("button", { name: /^qwen3/ }));
  await openVersions();
  fireEvent.change(screen.getByRole("combobox", { name: "Baixar no" }), { target: { value: laptop.id } });
  fireEvent.click(await screen.findByRole("button", { name: "Baixar o qwen3 4b, 2,5 GB" }));
  await waitFor(() => expect(writes()).toEqual([expect.objectContaining({ pathname: `/api/ai/machines/${laptop.id}/models/ollama~qwen3~4b/request` })]));
  unmount();

  await open();
  openComputerRow();
  await openVersions();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Baixar o qwen3 4b, 2,5 GB" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Abra um terminal neste computador");
  expect(writes()).toEqual([]);
});

test("cada modelo mostra o tamanho, se roda bem, fica lento ou não cabe, e só os que cabem têm Baixar", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });
  openComputerRow();

  expect(screen.getByText("Rodam no mesa-linux e não cobram por pedido.")).toBeInTheDocument();
  expect(screen.getByText("mesa-linux, ligado")).toBeInTheDocument();
  const list = models();
  expect(list.getByText("2,6 GB no disco, 8 GB de RAM recomendados").closest("li")).toHaveTextContent("Roda bem neste computador");
  expect(list.getByText("Fica lento neste computador").closest("li")).toHaveTextContent("12,1 GB no disco, 16 GB de RAM recomendados");
  expect(list.getByText("Não cabe na memória livre agora").closest("li")).toHaveTextContent("Modelo enorme");
  expect(list.getByText("Pronto para usar na conversa").closest("li")).toHaveTextContent("Qwen3.5-9B");
  expect(list.getByRole("button", { name: "Baixar o Bonsai 2 9B, 2,6 GB" })).toBeInTheDocument();
  expect(list.getByRole("button", { name: "Baixar o gpt-oss-20b, 12,1 GB" })).toBeInTheDocument();
  expect(list.queryByRole("button", { name: /Modelo enorme/ })).not.toBeInTheDocument();
  expect(list.getAllByRole("button", { name: /Qwen3/ }).map((button) => button.getAttribute("aria-label"))).toEqual(["Excluir o Qwen3.5-9B"]);
  // Escolher o modelo é no seletor da conversa: aqui não há "Usar".
  expect(screen.queryByRole("button", { name: /^Usar/ })).not.toBeInTheDocument();
});

test("a linha vai para Ligados quando há modelo pronto num computador ligado, e o selo diz qual", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });

  expect(services("Ligados")).toContain("computer-models");
  expect(computerRow()).toHaveAccessibleName("Modelos no computador Qwen3.5-9B");
});

test("baixar pede ao computador: o pedido é enviado, o botão passa a cancelar e o leitor de tela é avisado", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });
  openComputerRow();

  press("Baixar o Bonsai 2 9B, 2,6 GB");

  await waitFor(() => expect(models().getByText("Pedido enviado. O computador o lê em até 1 minuto.")).toBeInTheDocument());
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000001/models/bonsai-2-9b/request", body: { action: "download" } })]);
  expect(notice()).toBe("Pedido enviado: baixar o Bonsai 2 9B.");
  expect(models().queryByRole("button", { name: "Baixar o Bonsai 2 9B, 2,6 GB" })).not.toBeInTheDocument();
  expect(models().getByRole("button", { name: "Cancelar o pedido de baixar o Bonsai 2 9B" })).toBeInTheDocument();
});

test("cancelar o pedido e parar um download pedem 'stop' ao computador", async () => {
  const downloading = machineModelFixture({ ...GEMMA, state: "downloading", downloadedBytes: 2_300_000_000 });
  await open({ machines: [machineFixture({ models: [machineModelFixture(), downloading] })] });
  openComputerRow();

  expect(models().getByText("Baixando 2,3 de 4,6 GB, 50%")).toBeInTheDocument();
  press("Parar de baixar o Gemma 4 E4B");

  await waitFor(() => expect(models().getByText("Pedido para parar enviado. O computador o lê em até 1 minuto.")).toBeInTheDocument());
  expect(writes().at(-1)).toMatchObject({ method: "PUT", body: { action: "stop" } });
  expect(notice()).toBe("Pedido enviado: parar o Gemma 4 E4B.");
  expect(models().queryByRole("button", { name: /Gemma/ })).not.toBeInTheDocument();
});

test("o pedido enviado a um computador desligado diz que ele o lê quando ligar", async () => {
  const off = machineFixture({ online: false, lastSeenAt: "2026-12-24T09:50:00.000Z", models: [machineModelFixture()] });
  await open({ machines: [off] });
  openComputerRow();

  expect(screen.getByText(/^mesa-linux, desligado, visto há/)).toBeInTheDocument();
  press("Baixar o Bonsai 2 9B, 2,6 GB");

  await waitFor(() =>
    expect(models().getByText("Pedido enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas.")).toBeInTheDocument());
});

test("a falha do último pedido diz o motivo e o que fazer, e deixa pedir de novo", async () => {
  const failed = [
    machineModelFixture({ failure: "no_space" }),
    machineModelFixture({ ...GEMMA, failure: "needs_program" }),
    machineModelFixture({ id: "g", name: "gpt-oss-20b", failure: "failed" }),
  ];
  await open({ machines: [machineFixture({ models: failed })] });
  openComputerRow();

  expect(models().getByText("Sem espaço no disco do computador. Libere espaço nele e peça de novo.")).toBeInTheDocument();
  expect(models().getByText(/Falta o programa que roda o modelo, e instalá-lo pede o seu ok no computador/)).toBeInTheDocument();
  expect(models().getByText("O download falhou. Confira a internet do computador e peça de novo.")).toBeInTheDocument();
  expect(models().getByRole("button", { name: "Baixar o Bonsai 2 9B, 2,6 GB" })).toBeInTheDocument();
});

test("com mais de um computador, cada um tem o seu grupo e o botão diz de qual", async () => {
  const desk = machineFixture({ models: [machineModelFixture()] });
  const laptop = machineFixture({ id: "00000000-0000-4000-8000-000000000002", name: "notebook", models: [machineModelFixture()] });
  await open({ machines: [desk, laptop] });
  openComputerRow();

  expect(screen.getByText("Rodam nos seus computadores e não cobram por pedido.")).toBeInTheDocument();
  press("Baixar o Bonsai 2 9B, 2,6 GB, no notebook");

  await waitFor(() => expect(models("notebook").getByText(/^Pedido enviado/)).toBeInTheDocument());
  expect(models("mesa-linux").queryByText(/^Pedido enviado/)).not.toBeInTheDocument();
  expect(writes().at(-1)).toMatchObject({ pathname: "/api/ai/machines/00000000-0000-4000-8000-000000000002/models/bonsai-2-9b/request" });
});

test("uma falha ao pedir diz que não deu e deixa pedir de novo; o modelo que sumiu do computador atualiza a lista", async () => {
  await open({
    machines: [machineFixture({ models: [machineModelFixture()] })],
    answer: (method) => (method === "PUT" ? { status: 500 } : undefined),
  });
  openComputerRow();
  press("Baixar o Bonsai 2 9B, 2,6 GB");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível enviar o pedido. Confira a internet e tente de novo.");
  expect(models().getByRole("button", { name: "Baixar o Bonsai 2 9B, 2,6 GB" })).toBeInTheDocument();
});

test("o modelo que o computador não tem mais: o aviso, e a lista é lida de novo", async () => {
  await open({
    machines: [machineFixture({ models: [machineModelFixture()] })],
    answer: (method) => (method === "PUT" ? { status: 404, code: "model_not_on_machine" } : undefined),
  });
  openComputerRow();
  press("Baixar o Bonsai 2 9B, 2,6 GB");

  expect(await screen.findByRole("alert")).toHaveTextContent("Esse computador não tem mais esse modelo na lista dele. A lista foi atualizada.");
  expect(api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/ai/machines").length).toBeGreaterThan(1);
});

test("a busca acha os modelos: lista só os que casam, abre a linha e a contagem soma os modelos", async () => {
  await open({ machines: [machineFixture({ models: catalog() })] });

  type(screen.getByRole("searchbox", { name: "Buscar serviço" }), "gemma");

  expect(services("Resultados")).toEqual(["computer-models"]);
  expect(models().getAllByRole("listitem")).toHaveLength(1);
  expect(models().getByText("4,6 GB no disco, 8 GB de RAM recomendados")).toBeInTheDocument();
  expect(screen.getByText("1", { selector: "[aria-hidden]" })).toBeInTheDocument();

  type(screen.getByRole("searchbox", { name: "Buscar serviço" }), "baixar");
  expect(models().getAllByRole("listitem")).toHaveLength(5);
});

test("o progresso é relido sozinho enquanto algo baixa", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ machines: [machineFixture({ models: [machineModelFixture({ state: "downloading", downloadedBytes: 260_000_000 })] })] });
  openComputerRow();
  expect(models().getByText("Baixando 0,3 de 2,6 GB, 10%")).toBeInTheDocument();

  api.store.table<{ id: string; machines: MachineDto[] }>("machines").get("machines")!.machines[0]!.models[0]!.downloadedBytes = 1_300_000_000;
  await act(() => vi.advanceTimersByTimeAsync(10_500));

  expect(models().getByText("Baixando 1,3 de 2,6 GB, 50%")).toBeInTheDocument();
});
