import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FreeUsageDto, ModelOptionsDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetModelSelectionStore } from "@/lib/agent-chat/model-selection-store";
import { resetPersonAgentsStore } from "@/lib/model-picker/person-agents-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { setReadOnly } from "@/lib/session/read-only-store";
import { type FakeApi, type FakeResult, createFakeApi } from "@/test/fake-api";
import { personAgentsArea, personAgentsFixture } from "@/test/fake-api/person-agents";
import { providerFixture, providerKeyFixture, providersArea, type ProvidersSeed, settleKey } from "@/test/fake-api/providers";
import { CLAUDE_CODE_PROVIDER, companiesOf, modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import { ModelsScreen } from "./models-screen";

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

const CATALOG = [
  providerFixture("anthropic", "Anthropic"), providerFixture("google", "Google"), providerFixture("groq", "Groq"),
  providerFixture("openai", "OpenAI"), providerFixture("opencode-go", "OpenCode Go"), providerFixture("opencode", "OpenCode Zen"),
  providerFixture("openrouter", "OpenRouter"), providerFixture("xai", "xAI"),
];

const withKey = (id: string, patch = providerKeyFixture()) =>
  CATALOG.map((provider) => (provider.id === id ? { ...provider, connected: patch.status === "valid", current: patch } : provider));

const limited = (remaining: number): FreeUsageDto => ({ status: "limited", model: "gratis", used: 20 - remaining, limit: 20, remaining });

function claudeOptions(): ModelOptionsDto {
  const base = modelOptionsFixture();
  const providers = [...base.providers, CLAUDE_CODE_PROVIDER];
  return { ...base, providers, companies: companiesOf(providers, base.efforts) };
}

interface Open {
  seed?: ProvidersSeed;
  modelOptions?: ModelOptionsDto;
  model?: "on" | "off";
  freeUsage?: FreeUsageDto;
  /** Troca a resposta de uma chamada; `undefined` deixa a API falsa responder. */
  answer?: (method: string, path: string) => FakeResult | "offline" | undefined;
}

async function open({ seed, modelOptions, model = "on", freeUsage = { status: "off" }, answer }: Open = {}) {
  api = createFakeApi({
    areas: [
      requestsArea({ model, freeUsage, ...(modelOptions ? { modelOptions } : {}) }),
      providersArea({ providers: CATALOG, ...seed }),
      personAgentsArea(personAgentsFixture()),
    ],
  });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const other = answer?.(init?.method ?? "GET", path);
    if (other === "offline") throw new TypeError("offline");
    if (other) throw new ApiError(other.status, "recusado", other.code);
    return api.authedFetch(path, init);
  });
  const view = render(<ModelsScreen userId="user-1" />);
  await screen.findByRole("heading", { level: 1, name: "Modelos e agentes" });
  return view;
}

beforeEach(() => {
  net.authedFetch.mockReset();
  resetModelSelectionStore();
  resetPersonAgentsStore();
});
afterEach(() => {
  setReadOnly(false);
  vi.useRealTimers();
});

const list = (name: "Ligados" | "Para ligar" | "Resultados") => screen.getByRole("list", { name });
/** O nome do serviço de cada linha de uma seção. */
const services = (name: "Ligados" | "Para ligar" | "Resultados") =>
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

test("mostra o modelo em uso, o saldo grátis, os agentes, os ligados e três serviços para ligar", async () => {
  await open({
    seed: { providers: withKey("anthropic"), default: { default: { provider: "anthropic", model: "anthropic-1", effort: "medium" }, status: "ready" } },
    freeUsage: limited(17),
  });

  const card = screen.getByRole("region", { name: "Em uso agora" });
  expect(card).toHaveTextContent("Anthropic 1");
  expect(card).toHaveTextContent("Pela Anthropic, esforço médio");
  expect(screen.getByText("Restam 17 de 20 pedidos grátis.")).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: "Agentes, Programador e mais 4" })).toHaveAttribute("href", "/user-1/agentes");
  expect(services("Ligados")).toEqual(["anthropic"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Chave que termina em 4f2a");
  expect(services("Para ligar")).toEqual(["openai", "xai", "google"]);
  press("Ver todos os serviços");
  expect(services("Para ligar")).toEqual(["openai", "xai", "google", "opencode", "openrouter", "groq"]);
  await waitFor(() => expect(row("OpenCode")).toHaveFocus());
  expect(screen.queryByRole("button", { name: "Ver todos os serviços" })).not.toBeInTheDocument();
});

test("com o grátis acabado e sem modelo, avisa e põe Anthropic, OpenAI e OpenRouter na frente", async () => {
  await open({ model: "off", freeUsage: limited(0) });

  const card = screen.getByRole("region", { name: "Em uso agora" });
  expect(card).toHaveTextContent("Os seus 20 pedidos grátis acabaram");
  expect(card).toHaveTextContent("Ligue um serviço abaixo para continuar.");
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  expect(screen.queryByText(/^Restam/)).not.toBeInTheDocument();
  expect(services("Para ligar")).toEqual(["anthropic", "openai", "openrouter", "opencode"]);
  expect(screen.queryByRole("list", { name: "Ligados" })).not.toBeInTheDocument();
});

test("cada serviço abre só com as formas de ligar que funcionam, um de cada vez", async () => {
  await open({ modelOptions: claudeOptions() });

  expect(services("Ligados")).toEqual(["anthropic"]);
  expect(row("Anthropic")).toHaveAccessibleName("Anthropic Claude (local)");
  press(/^Anthropic/);
  const anthropic = row("Anthropic").closest("li")!;
  expect(anthropic).toHaveTextContent("No seu computador, conectado agora");
  expect(anthropic).toHaveTextContent("Pronto");
  expect(within(anthropic).getByRole("button", { name: "Colar a chave da Anthropic" })).toBeEnabled();

  press("Ver todos os serviços");
  press(/^OpenCode/);
  expect(row("Anthropic")).toHaveAttribute("aria-expanded", "false");
  const opencode = row("OpenCode").closest("li")!;
  expect(opencode).toHaveTextContent("Plano OpenCode Go");
  expect(opencode).toHaveTextContent("Cole a chave da assinatura");
  expect(opencode).toHaveTextContent("Você paga pelo uso");

  press(/^OpenAI/);
  const openai = row("OpenAI").closest("li")!;
  expect(within(openai).getAllByRole("listitem")).toHaveLength(1);
  expect(screen.queryByText(/Codex|ChatGPT|Entrar com|OpenCode \(local\)|no computador/)).not.toBeInTheDocument();
});

test("colar uma chave: confere, liga, mostra só os quatro últimos e não a guarda em lugar nenhum", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  press(/^OpenAI/);
  press("Colar a chave da OpenAI");

  const input = field("Chave da OpenAI");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "off");
  expect(input).toHaveFocus();
  expect(screen.getByText("Um código que a OpenAI dá para você usar o serviço e pagar pelo uso.")).toBeInTheDocument();
  type(input, "curta");
  expect(screen.getByRole("button", { name: "Ligar" })).toBeDisabled();
  type(input, `  ${KEY}  `);
  press("Ligar");
  expect(screen.getByRole("button", { name: "Ligando..." })).toBeDisabled();

  expect(await screen.findByRole("button", { name: "Conferindo..." })).toBeDisabled();
  expect(input).toHaveValue("");
  expect(writes()).toEqual([expect.objectContaining({ method: "PUT", pathname: "/api/ai/vault/openai", body: { value: KEY } })]);
  // Enquanto confere, a linha fica onde estava.
  expect(services("Para ligar")).toContain("openai");

  await answers("openai", "valid");
  await waitFor(() => expect(services("Ligados")).toEqual(["openai"]));
  expect(notice()).toBe("OpenAI ligada.");
  expect(screen.queryByLabelText("Chave da OpenAI")).not.toBeInTheDocument();
  await waitFor(() => expect(row("OpenAI")).toHaveFocus());
  expect(row("OpenAI")).toHaveAccessibleName("OpenAI Chave que termina em abcd");
  expect(row("OpenAI").closest("li")).toHaveTextContent("Termina em abcd");
  expect(document.body.innerHTML).not.toContain(KEY);
  // A primeira chave aceita vira o padrão: o cartão acompanha.
  await waitFor(() => expect(screen.getByRole("region", { name: "Em uso agora" })).toHaveTextContent("OpenAI 1"));
});

test("a chave recusada diz isso ao lado do campo, e a sem resposta pede para colar de novo", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  press(/^Google/);
  press("Colar a chave do Google");
  const input = field("Chave do Google");
  type(input, KEY);
  press("Ligar");
  await screen.findByRole("button", { name: "Conferindo..." });

  await answers("google", "no_answer");
  await waitFor(() => expect(input).toHaveAccessibleDescription(/O serviço não respondeu\. Cole a chave de novo para tentar outra vez\./));
  expect(notice()).toBe("Google: o serviço não respondeu.");

  type(input, KEY);
  expect(input).not.toHaveAttribute("aria-invalid");
  press("Ligar");
  await screen.findByRole("button", { name: "Conferindo..." });
  await answers("google", "rejected");
  await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
  expect(input).toHaveAccessibleDescription(/O serviço recusou esta chave\. Cole outra\./);
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(notice()).toBe("Google: chave recusada.");

  press("Cancelar");
  await waitFor(() => expect(services("Ligados")).toEqual(["google"]));
  expect(row("Google")).toHaveAccessibleName("Google Chave recusada");
  expect(row("Google").closest("li")).toHaveTextContent("Recusada pelo serviço. Cole outra.");
});

test.each([
  ["sem rede", "offline", "Não foi possível salvar a chave. Confira a internet e tente de novo."],
  ["com o limite de gravações", { status: 429, code: "rate_limited" }, /Você salvou chaves demais em pouco tempo\./],
  ["sem o vault", { status: 503, code: "vault_not_ready" }, "O vault não está pronto neste servidor. Nada foi gravado."],
] as const)("salvar %s diz por quê e mantém o que foi digitado", async (_case, response, text) => {
  await open({ answer: (method) => (method === "PUT" ? response : undefined) });
  press(/^OpenAI/);
  press("Colar a chave da OpenAI");
  type(field("Chave da OpenAI"), KEY);
  press("Ligar");

  expect(await screen.findByText(text, { selector: "[role=alert]:not([class*=warning])" })).toBeInTheDocument();
  expect(field("Chave da OpenAI")).toHaveValue(KEY);
  expect(field("Chave da OpenAI")).toHaveAttribute("aria-invalid", "true");
});

test("cancelar, fechar a linha e sair da página descartam o que foi digitado", async () => {
  await open();
  press(/^OpenAI/);
  press("Colar a chave da OpenAI");
  type(field("Chave da OpenAI"), KEY);
  press("Cancelar");
  await waitFor(() => expect(screen.getByRole("button", { name: "Colar a chave da OpenAI" })).toHaveFocus());

  press("Colar a chave da OpenAI");
  expect(field("Chave da OpenAI")).toHaveValue("");
  type(field("Chave da OpenAI"), KEY);
  act(() => void window.dispatchEvent(new Event("pagehide")));
  expect(field("Chave da OpenAI")).toHaveValue("");

  type(field("Chave da OpenAI"), KEY);
  fireEvent.keyDown(field("Chave da OpenAI"), { key: "Escape" });
  expect(screen.queryByLabelText("Chave da OpenAI")).not.toBeInTheDocument();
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
  // A linha volta para "Para ligar" à vista, mesmo fora dos três primeiros.
  expect(services("Para ligar")).toEqual(["openai", "xai", "google", "groq"]);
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
  expect(screen.queryByRole("region", { name: "Em uso agora" })).not.toBeInTheDocument();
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

test("Trocar abre o seletor e muda o modelo padrão", async () => {
  const options = modelOptionsFixture();
  const providers = [providerFixture("anthropic", "Anthropic", {
    connected: true, current: providerKeyFixture(),
    models: [
      { id: "claude-opus-5-5", name: "Opus 5.5", efforts: ["low", "medium", "high"] },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: ["low", "medium", "high"] },
    ],
  })];
  await open({
    modelOptions: options,
    seed: { providers, default: { default: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, status: "ready" } },
  });
  const change = screen.getByRole("button", { name: "Trocar o modelo em uso" });
  change.focus();
  fireEvent.click(change);

  const picker = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  expect(within(picker).getByRole("heading", { name: "Modelo padrão" })).toBeInTheDocument();
  fireEvent.click(within(picker).getByRole("button", { name: "Opus 5.5" }));
  fireEvent.click(within(picker).getByRole("button", { name: "Fechar" }));

  await waitFor(() => expect(screen.getByRole("region", { name: "Em uso agora" })).toHaveTextContent("Opus 5.5"));
  expect(writes()).toEqual([expect.objectContaining({ pathname: "/api/ai/default-model", body: expect.objectContaining({ model: "claude-opus-5-5" }) })]);
  expect(notice()).toBe("Modelo padrão salvo: Opus 5.5 (Anthropic).");
});

test("falha ao ler mostra o aviso com nova tentativa, e a sessão vencida leva a entrar de novo", async () => {
  let failing: FakeResult | "offline" | undefined = "offline";
  api = createFakeApi({ areas: [requestsArea({ model: "off" }), providersArea({ providers: CATALOG }), personAgentsArea(personAgentsFixture())] });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/ai/providers" && failing === "offline") throw new TypeError("offline");
    if (path === "/api/ai/providers" && typeof failing === "object") throw new ApiError(failing.status, "recusado");
    return api.authedFetch(path, init);
  });
  const view = render(<ModelsScreen userId="user-1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível falar com o servidor.");
  failing = undefined;
  press("Tentar de novo");
  await screen.findByRole("heading", { level: 1, name: "Modelos e agentes" });
  view.unmount();

  failing = { status: 401 };
  render(<ModelsScreen userId="user-1" />);
  expect(await screen.findByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("quem veio pelo link da agenda vê só o aviso, sem busca nem pedidos ao servidor", () => {
  setReadOnly(true);
  const view = render(<ModelsScreen userId="user-1" />);

  expect(screen.getByText("Só quem entrou na própria conta liga serviços e escolhe o modelo.")).toBeInTheDocument();
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(net.authedFetch).not.toHaveBeenCalled();
  // Sai antes de o `afterEach` desligar o modo visitante.
  view.unmount();
});

test("sem o vault pronto, não dá para colar chave", async () => {
  await open({ seed: { ready: false } });

  expect(screen.getByRole("alert")).toHaveTextContent("O vault não está pronto neste servidor.");
  press(/^OpenAI/);
  expect(screen.getByRole("button", { name: "Colar a chave da OpenAI" })).toBeDisabled();
});
