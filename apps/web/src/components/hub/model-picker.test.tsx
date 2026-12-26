import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ModelEffort, ModelOptionsDto, RequestDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { EmbeddedModelPicker } from "@/components/model-picker/embedded-model-picker";
import { FAVORITES_KEY } from "@/lib/model-picker/favorites";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { machineFixture, machineModelFixture, machinesArea } from "@/test/fake-api/machines";
import { personAgentsArea, personAgentsFixture, storedPersonAgents } from "@/test/fake-api/person-agents";
import { advanceRequest, modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, useAgendaChat } from "./agent-chat-panel";

const { net, session } = vi.hoisted(() => ({
  net: { authedFetch: vi.fn() },
  session: { user: { userId: "user-1" } as { userId: string } | null, ready: true },
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));
vi.mock("@/components/agenda/agenda-refresh", () => ({ requestAgendaRefresh: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

const modelPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests/model");

function Harness() {
  const agenda = useAgendaChat({ live: true, pollMs: 5 });
  return <AgentChatPanel {...agenda} />;
}

function ask(text: string) {
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  const form = textbox.closest("form");
  if (!form) throw new Error("O campo de mensagem precisa estar dentro de um formulário.");
  fireEvent.change(textbox, { target: { value: text } });
  fireEvent.submit(form);
}

const overlay = () => document.querySelector<HTMLElement>("[data-model-sheet]");
const sheet = () => screen.queryByRole("dialog", { name: "Escolha do modelo" });
const dialog = () => screen.getByRole("dialog", { name: "Escolha do modelo" });
const title = () => within(dialog()).getByRole("heading", { level: 2 }).textContent;
const subtitle = () => within(dialog()).getByRole("heading", { level: 2 }).nextElementSibling?.textContent;
const block = (name: string) => within(dialog()).getByRole("group", { name });
const tab = (name: string) => within(block("Provedores")).getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")},`) });
const currentTab = () => strip().find((item) => item.getAttribute("aria-current") === "true")?.getAttribute("aria-label");
/** A linha de um modelo na aba de um provedor, que se abre se não é a que está à mostra. */
const row = (name: string, inTab: string) => {
  if (!within(dialog()).queryByRole("group", { name: inTab })) fireEvent.click(tab(inTab));
  return within(block(inTab)).getByRole("button", { name });
};
/** As linhas à mostra, cada uma com a aba dela. */
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-model-row]")]
  .map((item) => `${item.closest("[data-block]")?.getAttribute("aria-label") ?? "Resultados"}: ${item.getAttribute("aria-label")}`);
const marked = () => [...document.querySelectorAll<HTMLElement>('[data-model-row][aria-pressed="true"]')].map((item) => item.getAttribute("aria-label"));
const strip = () => within(block("Provedores")).getAllByRole("button");
const levels = () => within(block("Esforço")).getAllByRole("button").map((button) => button.textContent);
const level = () => within(block("Esforço")).getByRole("button", { pressed: true }).textContent;
const search = () => screen.getByRole("searchbox", { name: "Buscar modelo" });
const role = () => within(dialog()).getByRole("button", { name: /^Trocar o agente/ });
const menu = () => screen.queryByRole("menu", { name: "Agente" });
const menuItem = (name: string) => screen.getByRole("menuitemradio", { name: new RegExp(`^${name}:`) });
const press = (key: string, options: { shiftKey?: boolean } = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...options });
const closeSheet = () => fireEvent.click(within(dialog()).getByRole("button", { name: "Fechar" }));
const field = () => screen.getByRole("textbox", { name: "Mensagem para a IA" });
const form = () => field().closest("form");
const modeName = () => screen.getByRole("heading", { level: 2 });

/** O campo ja tem a escolha (as opcoes do servidor chegaram), mesmo sem mostra-la. */
async function choiceReady() {
  await waitFor(() => expect(form()).toHaveAttribute("data-model", "true"));
}

/** Envia `/model` e espera a folha aberta. */
function openPanel() {
  ask("/model");
  expect(form()).toHaveAttribute("data-model-open", "true");
  expect(sheet()).toBeInTheDocument();
}

async function enterModelMode(command = "/claude") {
  render(<Harness />);
  ask(command);
  await waitFor(() => expect(modeName()).toHaveTextContent("Modelo"));
  await choiceReady();
}

/** Abre o menu dos agentes e troca para o alvo. */
async function switchTo(name: string) {
  fireEvent.click(role());
  await waitFor(() => expect(menuItem(name)).toBeInTheDocument());
  fireEvent.click(menuItem(name));
}

function serve(modelOptions?: ModelOptionsDto, agents = personAgentsFixture()) {
  api = createFakeApi({ areas: [requestsArea({ model: "on", ...(modelOptions ? { modelOptions } : {}) }), personAgentsArea(agents)] });
  net.authedFetch.mockImplementation(api.authedFetch);
  return agents;
}

type Companies = ModelOptionsDto["companies"];
const connection = (provider: string, name: string, model: string, efforts: ModelEffort[], extra: { fast?: boolean; ultracode?: boolean } = {}) => ({
  provider, name, model, efforts, fast: false, ultracode: false, ...extra,
});

/** Duas empresas, com o Claude (local) e os modelos de cada tipo de controle de esforço. */
function catalog(): ModelOptionsDto {
  const steps: ModelEffort[] = ["low", "medium", "high"];
  const companies: Companies = [
    {
      id: "openai", name: "OpenAI",
      models: [{ id: "openai/gpt", name: "GPT 6.2 Sol", connections: [connection("openrouter", "OpenRouter", "openai/gpt", steps)] }],
    },
    {
      id: "anthropic", name: "Anthropic",
      models: [
        {
          id: "anthropic/opus", name: "Opus 5.5",
          connections: [
            connection("claude_code", "Claude (local)", "opus", steps, { fast: true, ultracode: true }),
            connection("anthropic", "Anthropic", "claude-opus-5-5", steps),
          ],
        },
        { id: "anthropic/sonnet", name: "Sonnet 5.5", connections: [connection("anthropic", "Anthropic", "claude-sonnet-5-5", steps)] },
        { id: "anthropic/toggle", name: "Claude Pensador", connections: [connection("anthropic", "Anthropic", "claude-toggle", ["none", "high"])] },
        { id: "anthropic/fixed", name: "Claude Fixo", connections: [connection("anthropic", "Anthropic", "claude-fixed", ["high"])] },
        { id: "anthropic/none", name: "Claude Érico", connections: [connection("anthropic", "Anthropic", "claude-none", [])] },
      ],
    },
  ];
  return { ...modelOptionsFixture(), companies };
}

beforeEach(() => {
  window.localStorage.clear();
  serve();
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
  session.user = { userId: "user-1" };
});

test("the field shows nothing of the model; /model opens the choice and closing gives the focus back to the text", async () => {
  render(<Harness />);
  await choiceReady();
  // O campo e a pilula: o texto, a onda e a seta, sem o modelo, o esforco nem o provedor.
  expect(form()).toHaveAttribute("data-layout", "pill");
  expect(screen.queryByRole("button", { name: "Sonnet 5.5" })).toBeNull();
  expect(sheet()).toBeNull();
  expect(overlay()).toBeNull();

  openPanel();
  expect(field()).toHaveValue("");
  expect(dialog()).toHaveFocus();
  closeSheet();
  expect(form()).toHaveAttribute("data-model-open", "false");
  expect(sheet()).toBeNull();
  expect(field()).toHaveFocus();
  // O /model nao vira mensagem.
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);

  // `/modelo` segue sendo o modo modelo do chat, e nele o /model abre a mesma escolha.
  ask("/modelo");
  await waitFor(() => expect(modeName()).toHaveTextContent("Modelo"));
  openPanel();
});

test("the sheet opens on the tab of the model in use and lists only the models of the provider of each tab", async () => {
  await enterModelMode();
  openPanel();

  expect(title()).toBe("Modelo da conversa");
  expect(subtitle()).toBe("Sonnet 5.5· Anthropic");
  expect(strip().map((item) => item.getAttribute("aria-label"))).toEqual([
    "Favoritos, 0 modelos", "Anthropic, 2 modelos", "OpenAI, 2 modelos", "OpenRouter, 1 modelo",
  ]);
  expect(rows()).toEqual([
    "Anthropic: Opus 5.5", "Anthropic: Sonnet 5.5",
  ]);
  expect(marked()).toEqual(["Sonnet 5.5"]);
  fireEvent.click(tab("OpenAI"));
  expect(rows()).toEqual(["OpenAI: GPT 6.2 Sol", "OpenAI: GPT 6.2 Mini"]);
  expect(marked()).toEqual([]);
  fireEvent.click(tab("Favoritos"));
  expect(rows()).toEqual([]);
  expect(within(dialog()).getByText(/Nenhum favorito ainda/)).toBeInTheDocument();
  expect(within(dialog()).queryByText("Em uso")).toBeNull();
  expect(levels()).toEqual(["Baixo", "Médio", "Alto", "Máximo"]);
  expect(level()).toBe("Médio");
  expect(search()).toHaveAttribute("placeholder", "Buscar em 0 modelos");
  // Na conversa não há "Igual à conversa".
  expect(within(dialog()).queryByRole("button", { name: "Igual à conversa" })).toBeNull();
});

test("in a new chat the pick goes with the next request to the agenda assistant", async () => {
  render(<Harness />);
  await choiceReady();

  openPanel();
  fireEvent.click(row("Opus 5.5", "Anthropic"));
  fireEvent.click(screen.getByRole("button", { name: "Alto" }));
  // Escolher não fecha a folha.
  expect(sheet()).toBeInTheDocument();
  closeSheet();

  ask("o que tenho amanhã?");

  const sent = () => api.calls.find((call) => call.method === "POST" && call.pathname === "/api/requests");
  await waitFor(() => expect(sent()).toBeDefined());
  expect(sent()?.body).toMatchObject({ text: "o que tenho amanhã?", model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } });
  expect(modelPosts()).toHaveLength(0);
});

test("in a conversation that already started the sheet switches only that conversation and its answer carries the footer", async () => {
  await enterModelMode();
  ask("oi");
  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  const [id] = [...api.store.table<RequestDto>("requests").keys()];
  advanceRequest(api, id as string, { status: "completed", message: "Oi!" });
  await waitFor(() => expect(screen.getByText("Oi!")).toBeInTheDocument());

  openPanel();
  expect(marked()).toEqual(["Sonnet 5.5"]);
  fireEvent.click(row("GPT 6.2 Mini", "OpenAI"));
  expect(marked()).toEqual(["GPT 6.2 Mini"]);
  closeSheet();

  ask("e amanhã?");
  await waitFor(() => expect(modelPosts()).toHaveLength(2));
  expect(modelPosts()[1]?.body).toMatchObject({ text: "e amanhã?", sessionId: id, model: { provider: "openai", model: "gpt-6.2-mini", effort: "medium" } });
});

test("with no provider key in this environment the chat explains, leads to Settings and /model is not sent as a message", async () => {
  api = createFakeApi({ areas: [requestsArea()] });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<Harness />);

  await waitFor(() => expect(api.calls.some((call) => call.pathname === "/api/requests/model/options")).toBe(true));
  expect(form()).toHaveAttribute("data-model", "false");
  expect(screen.getByText(/Nenhum provedor de modelos está ligado/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", "/user-1/provedores");

  ask("/model");
  expect(field()).toHaveValue("");
  expect(sheet()).toBeNull();
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);
});

test("the effort shows the levels of the chosen model, marks and sends the one in effect, and keeps what was asked", async () => {
  // O Opus com os sete niveis, o Sonnet so ate o alto e o Mini sem nenhum.
  const options = modelOptionsFixture({ default: { provider: "anthropic", model: "claude-opus-5-5", effort: "xhigh", fast: true } });
  const accepted = new Map<string, string[]>([
    ["claude-opus-5-5", ["none", "minimal", "low", "medium", "high", "xhigh", "max"]],
    ["claude-sonnet-5-5", ["low", "medium", "high"]],
    ["gpt-6.2-mini", []],
  ]);
  for (const model of options.companies.flatMap((company) => company.models)) {
    for (const item of model.connections) item.efforts = (accepted.get(item.model) ?? ["low"]) as typeof item.efforts;
  }
  serve(options);
  await enterModelMode();
  openPanel();

  expect(levels()).toEqual(["Nenhum", "Mínimo", "Baixo", "Médio", "Alto", "Alto extra", "Máximo"]);
  expect(level()).toBe("Alto extra");

  fireEvent.click(row("Sonnet 5.5", "Anthropic"));
  expect(levels()).toEqual(["Baixo", "Médio", "Alto"]);
  expect(level()).toBe("Alto");

  fireEvent.click(row("GPT 6.2 Mini", "OpenAI"));
  expect(within(dialog()).queryByRole("group", { name: "Esforço" })).toBeNull();
  expect(within(dialog()).getByText("Este modelo não tem ajuste de esforço.")).toBeInTheDocument();

  // O pedido leva o nivel que vale no modelo e nenhuma chave que ele nao tem.
  fireEvent.click(row("Sonnet 5.5", "Anthropic"));
  closeSheet();
  ask("oi");
  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  expect(modelPosts()[0]?.body).toMatchObject({ model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" } });
  expect(modelPosts()[0]?.body).not.toHaveProperty("model.fast");

  // A conversa guarda o que valeu; o nivel pedido segue no seletor e volta no modelo que o aceita.
  await screen.findByText("Falando com Sonnet 5.5…");
  openPanel();
  fireEvent.click(row("Opus 5.5", "Anthropic"));
  expect(level()).toBe("Alto extra");
});

test("the effort is a switch or a fixed sentence when the model has no steps, and the extra keys only on the local Claude", async () => {
  serve(catalog());
  await enterModelMode();
  openPanel();
  const toggle = (name: string) => within(dialog()).queryByRole("switch", { name });

  fireEvent.click(row("Claude Fixo", "Anthropic"));
  expect(within(dialog()).getByText("Este modelo trabalha sempre com esforço alto.")).toBeInTheDocument();
  expect(toggle("Ultracode")).toBeNull();

  fireEvent.click(row("Claude Pensador", "Anthropic"));
  expect(toggle("Pensar antes de responder")).toHaveAttribute("aria-checked", "true");
  fireEvent.click(toggle("Pensar antes de responder") as HTMLElement);
  expect(toggle("Pensar antes de responder")).toHaveAttribute("aria-checked", "false");

  fireEvent.click(row("Opus 5.5", "Anthropic"));
  // Na aba de um provedor a escolha é por ele: sem pílulas de conexão, e as duas chaves são do Claude (local).
  expect(within(dialog()).queryByRole("group", { name: "Por qual conexão" })).toBeNull();
  expect(subtitle()).toBe("Opus 5.5· Anthropic");
  expect(toggle("Ultracode")).toBeNull();
  expect(row("Opus 5.5", "Claude (local)")).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(row("Opus 5.5", "Claude (local)"));
  expect(subtitle()).toBe("Opus 5.5· Claude (local)");
  fireEvent.click(toggle("Ultracode") as HTMLElement);
  fireEvent.click(toggle("Modo rápido") as HTMLElement);
  expect(toggle("Modo rápido")).toHaveAttribute("aria-checked", "true");

  fireEvent.click(row("Opus 5.5", "Anthropic"));
  expect(toggle("Ultracode")).toBeNull();
  expect(toggle("Modo rápido")).toBeNull();

  // Desligar o pensamento vai no pedido como "nenhum".
  fireEvent.click(row("Claude Pensador", "Anthropic"));
  expect(toggle("Pensar antes de responder")).toHaveAttribute("aria-checked", "false");
  closeSheet();
  ask("oi");
  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  expect(modelPosts()[0]?.body).toMatchObject({ model: { provider: "anthropic", model: "claude-toggle", effort: "none" } });
});

test("the star keeps a model in the favorites tab, on the device, and there the connection is chosen by the pills", async () => {
  serve(catalog());
  await enterModelMode();
  openPanel();
  const star = (name: string, inTab: string) => {
    row(name, inTab);
    fireEvent.click(within(block(inTab)).getByRole("button", { name: `Favoritar: ${name}` }));
  };
  star("Opus 5.5", "Anthropic");
  // Favoritar não escolhe nem troca de aba.
  expect(currentTab()).toMatch(/^Anthropic,/);
  star("GPT 6.2 Sol", "OpenRouter");
  fireEvent.click(tab("Favoritos"));
  expect(rows()).toEqual(["Favoritos: Opus 5.5", "Favoritos: GPT 6.2 Sol"]);
  expect(marked()).toEqual([]);
  expect(JSON.parse(window.localStorage.getItem(FAVORITES_KEY) ?? "[]")).toEqual(["anthropic/opus", "openai/gpt"]);

  fireEvent.click(row("Opus 5.5", "Favoritos"));
  const pills = within(row("Opus 5.5", "Favoritos").closest("[data-row]") as HTMLElement).getByRole("group", { name: "Por qual conexão" });
  fireEvent.click(within(pills).getByRole("button", { name: "Claude (local)" }));
  expect(subtitle()).toBe("Opus 5.5· Claude (local)");

  fireEvent.click(within(block("Favoritos")).getByRole("button", { name: "Tirar dos favoritos: GPT 6.2 Sol" }));
  closeSheet();
  openPanel();
  // O escolhido é um favorito: a folha abre neles.
  expect(rows()).toEqual(["Favoritos: Opus 5.5"]);
});

test("only the connected providers have a tab, not the companies a reseller brings", async () => {
  const options = catalog();
  for (const model of options.companies.flatMap((company) => company.models)) {
    model.connections = [connection("openrouter", "OpenRouter", model.id, ["low"])];
  }
  options.default = { provider: "openrouter", model: "openai/gpt", effort: "low" };
  serve(options);
  await enterModelMode("/modelo");
  openPanel();
  expect(strip().map((item) => item.getAttribute("aria-label"))).toEqual(["Favoritos, 0 modelos", "OpenRouter, 6 modelos"]);
  expect(rows()).toHaveLength(6);
});

test("the strip swaps the list, the arrows walk both and the mouse wheel scrolls it sideways", async () => {
  await enterModelMode();
  openPanel();
  expect(tab("Anthropic")).toHaveAttribute("aria-current", "true");

  fireEvent.click(tab("OpenAI"));
  expect(tab("OpenAI")).toHaveAttribute("aria-current", "true");
  row("GPT 6.2 Sol", "OpenAI").focus();
  press("ArrowDown");
  expect(row("GPT 6.2 Mini", "OpenAI")).toHaveFocus();
  press("Home");
  expect(row("GPT 6.2 Sol", "OpenAI")).toHaveFocus();
  press("End");
  expect(row("GPT 6.2 Mini", "OpenAI")).toHaveFocus();

  // Só a aba marcada está na ordem do Tab; as setas andam pela faixa.
  expect(strip().filter((button) => button.tabIndex === 0)).toEqual([tab("OpenAI")]);
  tab("OpenAI").focus();
  press("ArrowRight");
  expect(tab("OpenRouter")).toHaveFocus();
  press("ArrowRight");
  expect(tab("Favoritos")).toHaveFocus();
  press("End");
  expect(tab("OpenRouter")).toHaveFocus();

  // Com mais abas do que cabem, a roda do mouse anda de lado e a seta da ponta aparece.
  const scroller = block("Provedores");
  const arrow = (side: string) => scroller.parentElement?.querySelector(`[data-side="${side}"]`);
  expect(arrow("after")).toBeNull();
  Object.defineProperty(scroller, "clientWidth", { value: 200, configurable: true });
  Object.defineProperty(scroller, "scrollWidth", { value: 600, configurable: true });
  scroller.scrollLeft = 0;
  expect(fireEvent.wheel(scroller, { deltaY: 120 })).toBe(false);
  expect(scroller.scrollLeft).toBe(120);
  fireEvent.scroll(scroller);
  expect(arrow("before")).not.toBeNull();
  expect(arrow("after")).not.toBeNull();
  scroller.scrollLeft = 400;
  fireEvent.scroll(scroller);
  expect(arrow("after")).toBeNull();
});

test("the search looks only in the tab on show, the strip stays, and switching the tab searches the other one", async () => {
  await enterModelMode();
  openPanel();
  fireEvent.click(tab("OpenAI"));
  const list = block("OpenAI").parentElement as HTMLElement;
  list.scrollTop = 70;
  fireEvent.change(search(), { target: { value: "opus" } });
  list.scrollTop = 0;
  fireEvent.change(search(), { target: { value: "" } });
  expect(list.scrollTop).toBe(70);
  expect(currentTab()).toMatch(/^OpenAI,/);

  expect(search()).toHaveAttribute("placeholder", "Buscar em 2 modelos");
  fireEvent.change(search(), { target: { value: "gemini" } });
  expect(screen.getByText("Nenhum modelo com esse nome.")).toBeInTheDocument();
  expect(currentTab()).toMatch(/^OpenAI,/);
  fireEvent.click(tab("OpenRouter"));
  expect(search()).toHaveValue("gemini");
  fireEvent.click(within(block("Resultados")).getByRole("button", { name: "Gemini 4 Neon" }));
  expect(search()).toHaveValue("");
  expect(currentTab()).toMatch(/^OpenRouter,/);
  expect(marked()).toEqual(["Gemini 4 Neon"]);
  expect(row("Gemini 4 Neon", "OpenRouter")).toHaveFocus();
});

test("the search ignores accents, puts the best result by the field and Escape undoes one layer at a time", async () => {
  serve(catalog());
  await enterModelMode();
  openPanel();
  const results = () => rows().map((text) => text.replace("Resultados: ", ""));

  search().focus();
  fireEvent.change(search(), { target: { value: "erico" } });
  expect(results()).toEqual(["Claude Érico"]);
  expect(currentTab()).toMatch(/^Anthropic,/);
  // O esforço segue na folha.
  expect(block("Esforço")).toBeInTheDocument();

  fireEvent.change(search(), { target: { value: "claude fi" } });
  expect(results()).toEqual(["Claude Fixo"]);
  fireEvent.change(search(), { target: { value: "anthropic s" } });
  expect(results()[0]).toBe("Sonnet 5.5");
  fireEvent.change(search(), { target: { value: "nada assim" } });
  expect(screen.getByText("Nenhum modelo com esse nome.")).toBeInTheDocument();

  press("Escape");
  expect(search()).toHaveValue("");
  expect(search()).toHaveFocus();
  press("Escape");
  expect(dialog()).toHaveFocus();

  fireEvent.change(search(), { target: { value: "opus" } });
  search().focus();
  fireEvent.keyDown(search(), { key: "Enter" });
  expect(search()).toHaveValue("");
  expect(marked()).toContain("Opus 5.5");
  expect(document.activeElement).toHaveAttribute("aria-label", "Opus 5.5");

  fireEvent.change(search(), { target: { value: "gpt" } });
  fireEvent.click(screen.getByRole("button", { name: "Limpar a busca" }));
  expect(search()).toHaveValue("");
  expect(search()).toHaveFocus();

  press("Escape");
  press("Escape");
  expect(sheet()).toBeNull();
  expect(field()).toHaveFocus();
});

test("closing without choosing changes nothing, a tap outside closes and the focus stays inside while open", async () => {
  await enterModelMode();
  openPanel();
  fireEvent.pointerDown(overlay() as HTMLElement);
  expect(sheet()).toBeNull();
  expect(field()).toHaveFocus();

  openPanel();
  const stops = () => [...dialog().querySelectorAll<HTMLElement>("button, input")].filter((element) => element.tabIndex >= 0);
  press("Tab", { shiftKey: true });
  expect(stops().at(-1)).toHaveFocus();
  press("Tab");
  expect(stops()[0]).toHaveFocus();
  (document.activeElement as HTMLElement).blur();
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(sheet()).toBeNull();

  ask("oi");
  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  expect(modelPosts()[0]?.body).toMatchObject({ model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } });
  expect(api.calls.some((call) => call.method === "PATCH" || call.method === "PUT")).toBe(false);
});

test("the menu switches between the conversation, the router and the agents: icon, title and model change together", async () => {
  const agents = serve();
  await enterModelMode();
  openPanel();

  fireEvent.click(role());
  await waitFor(() => expect(screen.getAllByRole("menuitemradio")).toHaveLength(7));
  expect(screen.getAllByRole("menuitemradio").map((item) => item.getAttribute("aria-label"))).toEqual([
    "Conversa: Responde no chat. Sonnet 5.5",
    "Roteador: Escolhe quem faz cada pedido. Modelo do app",
    "Programador: Escrever, corrigir e explicar código. Igual à conversa",
    "Pesquisador: Buscar e comparar na internet. Igual à conversa",
    "Revisor: Conferir um trabalho pronto. Igual à conversa",
    "Verificador: Confere o que vem da internet. Modelo do app",
    "Subagente: Ajuda os outros agentes. Igual à conversa",
  ]);
  expect(menuItem("Conversa")).toHaveFocus();
  // O pé do menu entra na volta das setas.
  press("ArrowUp");
  expect(screen.getByRole("menuitem", { name: "Criar agente" })).toHaveFocus();
  press("ArrowUp");
  expect(menuItem("Subagente")).toHaveFocus();
  press("Home");
  expect(menuItem("Conversa")).toHaveFocus();
  press("Escape");
  expect(menu()).toBeNull();
  expect(role()).toHaveFocus();
  expect(sheet()).toBeInTheDocument();
  fireEvent.click(role());
  press("Tab");
  expect(menu()).toBeNull();
  expect(role()).toHaveFocus();

  await switchTo("Programador");
  expect(role()).toHaveAccessibleName("Trocar o agente, agora: Programador");
  expect(role().querySelector("[data-icon]")).toHaveAttribute("data-icon", "code");
  expect(title()).toBe("Modelo do programador");
  expect(subtitle()).toBe("Sonnet 5.5· da conversa");
  expect(within(dialog()).getByText("Segue a conversa: esforço médio.")).toBeInTheDocument();
  expect(marked()).toEqual([]);

  fireEvent.click(row("GPT 6.2 Sol", "OpenAI"));
  fireEvent.click(screen.getByRole("button", { name: "Alto" }));
  expect(subtitle()).toBe("GPT 6.2 Sol· OpenAI");
  const stored = () => storedPersonAgents(api.store, agents).agents[0]?.model;
  await waitFor(() => expect(stored()).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "high" }));

  // A conversa não mudou.
  await switchTo("Conversa");
  expect(subtitle()).toBe("Sonnet 5.5· Anthropic");
  expect(level()).toBe("Médio");

  // Outra abertura começa na conversa e lê de novo o que o servidor guardou.
  closeSheet();
  openPanel();
  expect(title()).toBe("Modelo da conversa");
  await switchTo("Programador");
  expect(subtitle()).toBe("GPT 6.2 Sol· OpenAI");
  fireEvent.click(within(dialog()).getByRole("button", { name: "Igual à conversa" }));
  await waitFor(() => expect(stored()).toBeNull());
  expect(subtitle()).toBe("Sonnet 5.5· da conversa");
});

test("the router and the checker only list what the privacy rule accepts", async () => {
  const agents = serve();
  await enterModelMode();
  openPanel();

  await switchTo("Roteador");
  expect(title()).toBe("Modelo do roteador");
  expect(subtitle()).toBe("Modelo do app");
  expect(rows()).toEqual(["OpenRouter: Gemini 4 Neon"]);
  expect(within(dialog()).getByText("Por privacidade, aqui só valem os modelos pelo OpenRouter.")).toBeInTheDocument();
  fireEvent.click(row("Gemini 4 Neon", "OpenRouter"));
  await waitFor(() => expect(storedPersonAgents(api.store, agents).router.model).toEqual({ provider: "openrouter", model: "google/gemini-4-neon" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "Modelo do app" }));
  await waitFor(() => expect(storedPersonAgents(api.store, agents).router.model).toBeNull());

  await switchTo("Verificador");
  expect(title()).toBe("Modelo do verificador");
  expect(rows()).toEqual(["OpenRouter: Gemini 4 Neon"]);
  expect(within(dialog()).queryByRole("group", { name: "Esforço" })).toBeNull();
});

test("a choice that could not be saved goes back and says so next to it", async () => {
  serve();
  await enterModelMode();
  openPanel();
  await switchTo("Pesquisador");
  api.failNext("PATCH", "/api/ai/agents/ag-researcher", 500, "internal");

  fireEvent.click(row("Opus 5.5", "Anthropic"));

  expect(await screen.findByText("Não deu para guardar o modelo. Tente de novo.")).toHaveAttribute("role", "alert");
  expect(subtitle()).toBe("Sonnet 5.5· da conversa");
  expect(marked()).toEqual([]);

  // O aviso é daquela tentativa: a folha aberta de novo, com os agentes lidos de novo, não o repete.
  closeSheet();
  openPanel();
  await switchTo("Pesquisador");
  await waitFor(() => expect(screen.queryByText("Não deu para guardar o modelo. Tente de novo.")).toBeNull());
});

test("when the agents do not load the menu says so and tries again", async () => {
  await enterModelMode();
  api.failNext("GET", "/api/ai/agents", 500, "internal");
  openPanel();
  fireEvent.click(role());
  expect(await screen.findByText("Não deu para carregar os agentes.")).toBeInTheDocument();
  expect(screen.getAllByRole("menuitemradio")).toHaveLength(1);
  fireEvent.click(screen.getByRole("menuitem", { name: "Tentar de novo" }));
  await waitFor(() => expect(screen.getAllByRole("menuitemradio")).toHaveLength(7));
});

test("with the person's default without a key the sheet marks nothing and never swaps the provider", async () => {
  const mine = { provider: "groq", model: "openai/gpt-oss-120b", effort: "medium" } as const;
  serve(modelOptionsFixture({ unavailableDefault: mine }));
  await enterModelMode("/modelo");

  openPanel();
  expect(marked()).toEqual([]);
  expect(subtitle()).toBe("openai/gpt-oss-120b· groq");
  expect(within(dialog()).getByText("Este modelo não está disponível agora. Escolha outro.")).toBeInTheDocument();
  closeSheet();

  // Vai o padrão dela: é o servidor que responde que falta a chave.
  ask("oi");
  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  expect(modelPosts()[0]?.body).toMatchObject({ model: mine });
});

test("embedded, the picker stays on one target and hands the choice back to who opened it", async () => {
  const onClose = vi.fn();
  const target = { key: "new", kind: "agent", name: "", icon: "lightbulb" } as const;
  const opener = document.body.appendChild(document.createElement("button"));
  opener.focus();
  const { unmount } = render(<EmbeddedModelPicker target={target} value={null} onClose={onClose} />);
  await waitFor(() => expect(sheet()).toBeInTheDocument());

  expect(title()).toBe("Modelo do novo agente");
  expect(within(dialog()).getByRole("button", { name: "Novo agente" })).toBeDisabled();
  closeSheet();
  // Nada escolhido: nada volta.
  expect(onClose).toHaveBeenLastCalledWith();

  fireEvent.click(row("Opus 5.5", "Anthropic"));
  fireEvent.click(screen.getByRole("button", { name: "Alto" }));
  press("Escape");
  expect(onClose).toHaveBeenLastCalledWith({ model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } });
  // Não grava nada sozinho.
  expect(api.calls.some((call) => call.method !== "GET")).toBe(false);
  unmount();
  // O padrão da pessoa não tem como ficar sem modelo: a folha dele não oferece tirar.
  const { unmount: closeDefault } = render(<EmbeddedModelPicker target={{ key: "default", kind: "default", name: "", icon: "conversation" }} value={null} onClose={onClose} />);
  await waitFor(() => expect(sheet()).toBeInTheDocument());
  expect(title()).toBe("Modelo padrão");
  expect(within(dialog()).queryByRole("button", { name: /^(Modelo do app|Igual à conversa)$/ })).toBeNull();
  closeDefault();
  expect(opener).toHaveFocus();
  opener.remove();
});

const agentSheet = () => screen.queryByRole("dialog", { name: /^(Novo|Editar) agente$/ });
const openMenu = async () => {
  fireEvent.click(role());
  await waitFor(() => expect(screen.getByRole("menuitem", { name: "Criar agente" })).toBeInTheDocument());
};
const footer = () => within(menu() as HTMLElement).getAllByRole("menuitem").map((item) => item.textContent);

test("the menu creates an agent over the picker, without the model block, and switches to it", async () => {
  await enterModelMode();
  openPanel();
  await openMenu();
  expect(footer()).toEqual(["Criar agente"]);

  fireEvent.click(screen.getByRole("menuitem", { name: "Criar agente" }));
  const form = agentSheet() as HTMLElement;
  expect(within(form).queryByRole("button", { name: /^Trocar o modelo/ })).toBeNull();
  fireEvent.change(within(form).getByRole("textbox", { name: "Nome" }), { target: { value: "Jardim" } });
  fireEvent.change(within(form).getByRole("textbox", { name: "Quando usar" }), { target: { value: "Plantas" } });
  fireEvent.click(within(form).getByRole("button", { name: "Criar agente" }));

  await waitFor(() => expect(agentSheet()).toBeNull());
  expect(title()).toBe("Modelo de Jardim");
  expect(within(dialog()).getByRole("button", { name: "Igual à conversa" })).toHaveAttribute("aria-pressed", "true");
  expect(role()).toHaveFocus();
  // O envio da ficha não vira um pedido da conversa.
  expect(modelPosts()).toEqual([]);
});

test("the menu edits and removes the current agent, and removing it goes back to the conversation", async () => {
  await enterModelMode();
  openPanel();
  await openMenu();
  fireEvent.click(menuItem("Roteador"));
  await openMenu();
  expect(footer()).toEqual(["Criar agente"]);
  fireEvent.click(menuItem("Revisor"));
  await openMenu();
  expect(footer()).toEqual(["Criar agente", "Editar Revisor"]);

  fireEvent.click(screen.getByRole("menuitem", { name: "Editar Revisor" }));
  fireEvent.change(within(agentSheet() as HTMLElement).getByRole("textbox", { name: "Nome" }), { target: { value: "Crítico" } });
  fireEvent.click(within(agentSheet() as HTMLElement).getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(agentSheet()).toBeNull());
  expect(title()).toBe("Modelo de Crítico");
  expect(role()).toHaveFocus();

  await openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Editar Crítico" }));
  fireEvent.click(within(agentSheet() as HTMLElement).getByRole("button", { name: "Remover agente" }));
  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  await waitFor(() => expect(agentSheet()).toBeNull());
  expect(title()).toBe("Modelo da conversa");
  expect(role()).toHaveFocus();
});

test("escape over the picker closes only the agent form", async () => {
  await enterModelMode();
  openPanel();
  await openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Criar agente" }));

  press("Escape");
  expect(agentSheet()).toBeNull();
  expect(sheet()).toBeInTheDocument();
  expect(role()).toHaveFocus();
});

test("o Subagente não oferece o Claude (local)", async () => {
  serve(catalog());
  await enterModelMode();
  openPanel();
  await switchTo("Subagente");

  fireEvent.click(row("Opus 5.5", "Anthropic"));
  expect(subtitle()).toBe("Opus 5.5· Anthropic");
  expect(within(dialog()).queryByRole("button", { name: "Claude (local)" })).toBeNull();
});

/** A API falsa com a primeira leitura das opções presa até `answer`; `fail` a derruba como uma falta de rede. */
function holdOptions() {
  let answer = () => {};
  let fail = () => {};
  const held = new Promise<void>((resolve, reject) => {
    answer = resolve;
    fail = () => reject(new TypeError("Failed to fetch"));
  });
  net.authedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes("/model/options")) await held;
    return api.authedFetch(url, init);
  });
  return { answer: () => answer(), fail: () => fail() };
}

test("/model antes de a lista chegar avisa que está carregando e abre quando ela chega", async () => {
  const options = holdOptions();
  render(<Harness />);
  await waitFor(() => expect(field()).toBeEnabled());

  ask("/model");
  expect(field()).toHaveValue("");
  expect(screen.getByRole("status", { name: "Modelos" })).toHaveTextContent("Carregando os modelos...");
  expect(sheet()).toBeNull();

  options.answer();
  await waitFor(() => expect(sheet()).toBeInTheDocument());
  expect(screen.queryByRole("status", { name: "Modelos" })).toBeNull();
  expect(modelPosts()).toHaveLength(0);
});

test("quem volta a escrever antes de a lista chegar não é interrompido pela folha", async () => {
  const options = holdOptions();
  render(<Harness />);
  await waitFor(() => expect(field()).toBeEnabled());

  ask("/model");
  fireEvent.change(field(), { target: { value: "amanhã" } });
  expect(screen.queryByRole("status", { name: "Modelos" })).toBeNull();

  options.answer();
  await choiceReady();
  expect(sheet()).toBeNull();
  expect(field()).toHaveValue("amanhã");
});

test("quando a lista não chega o /model diz, e enviar de novo tenta outra vez", async () => {
  const options = holdOptions();
  render(<Harness />);
  await waitFor(() => expect(field()).toBeEnabled());

  ask("/model");
  options.fail();
  await waitFor(() => expect(screen.getByRole("status", { name: "Modelos" }))
    .toHaveTextContent("Não foi possível carregar os modelos. Envie /model de novo."));

  net.authedFetch.mockImplementation(api.authedFetch);
  ask("/model");
  await waitFor(() => expect(sheet()).toBeInTheDocument());
});

/** Os computadores da pessoa, para o grupo "No seu computador" do seletor. */
function serveComputers(...machines: ReturnType<typeof machineFixture>[]) {
  api = createFakeApi({ areas: [requestsArea({ model: "on" }), personAgentsArea(personAgentsFixture()), machinesArea(machines)] });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const READY = [
  machineModelFixture({ state: "ready" }),
  machineModelFixture({ id: "gemma-4-e4b", name: "Gemma 4 E4B", company: "Google", companyId: "google", bytes: 4_600_000_000, state: "ready" }),
  machineModelFixture({ id: "qwen", name: "Qwen3.5-9B", companyId: "qwen", state: "available" }),
];
const embedded = () => render(<EmbeddedModelPicker target={{ key: "default", kind: "default", name: "", icon: "conversation" }} value={null} onClose={vi.fn()} />);

/** A aba "Computador", aberta. */
async function computerTab() {
  await waitFor(() => expect(tab("Computador")).toBeInTheDocument());
  fireEvent.click(tab("Computador"));
  return block("No seu computador");
}
const labels = (group: HTMLElement) => within(group).getAllByRole("button").map((item) => item.getAttribute("aria-label"));

test("the Computador tab lists what is installed and what can be, visible but not choosable outside the conversation", async () => {
  serveComputers(machineFixture({ models: [...READY, machineModelFixture({ id: "big", name: "Grande demais", state: "available", fit: "no" })] }));
  const onClose = vi.fn();
  render(<EmbeddedModelPicker target={{ key: "default", kind: "default", name: "", icon: "conversation" }} value={null} onClose={onClose} />);
  const group = await computerTab();

  expect(within(group).getByRole("heading", { level: 3 })).toHaveTextContent("No seu computador");
  expect(labels(group)).toEqual(["Bonsai 2 9B, 2,6 GB", "Gemma 4 E4B, 4,6 GB", "Qwen3.5-9B, 2,6 GB, para baixar"]);
  // Só a aba do computador está à mostra.
  expect(document.querySelectorAll("[data-block]")).toHaveLength(1);
  const explanation = within(group).getByText(/Escolha estes modelos na conversa.*se baixam em Provedores/);
  for (const item of within(group).getAllByRole("button")) {
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveAttribute("aria-describedby", explanation.id);
  }
  // Sem estrela, sem marca de escolhido, e tocar não escolhe nem fecha nada.
  expect(within(group).queryByRole("button", { name: /Favoritar/ })).not.toBeInTheDocument();
  fireEvent.click(within(group).getByRole("button", { name: "Bonsai 2 9B, 2,6 GB" }));
  expect(onClose).not.toHaveBeenCalled();
  expect(marked()).toEqual([]);
  expect(api.calls.some((call) => call.method !== "GET")).toBe(false);
});

test("the Computador tab comes after the favorites, and the arrow keys reach its models", async () => {
  serveComputers(machineFixture({ models: READY }));
  embedded();
  const group = await computerTab();
  expect(strip().map((item) => item.getAttribute("aria-label")).slice(0, 2)).toEqual(["Favoritos, 0 modelos", "Computador, 3 modelos"]);
  const first = within(group).getByRole("button", { name: "Bonsai 2 9B, 2,6 GB" });

  first.focus();
  press("ArrowDown");
  expect(within(group).getByRole("button", { name: "Gemma 4 E4B, 4,6 GB" })).toHaveFocus();
  press("ArrowUp");
  expect(first).toHaveFocus();
});

test("without a computer the tab shows what can be installed; when the computers cannot be read there is no tab", async () => {
  serveComputers();
  const { unmount } = embedded();
  const group = await computerTab();
  expect(within(group).getByText(/Instale o app Candeia/)).toBeInTheDocument();
  for (const label of labels(group)) expect(label).toMatch(/para baixar$/);
  unmount();

  serve();
  embedded();
  await waitFor(() => expect(sheet()).toBeInTheDocument());
  expect(strip().some((item) => item.getAttribute("aria-label")?.startsWith("Computador"))).toBe(false);
  expect(rows().length).toBeGreaterThan(0);
});

test("no seletor da conversa o modelo de um computador ligado se escolhe, e a mensagem vai ao computador", async () => {
  serveComputers(machineFixture({ models: READY }));
  render(<Harness />);
  await choiceReady();
  openPanel();
  const group = await computerTab();
  expect(within(group).getByText(/a mensagem vai até ele/)).toBeInTheDocument();

  const bonsai = within(group).getByRole("button", { name: "Bonsai 2 9B, 2,6 GB" });
  expect(bonsai).not.toHaveAttribute("aria-disabled");
  expect(bonsai).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(bonsai);
  expect(within(group).getByRole("button", { name: "Bonsai 2 9B, 2,6 GB" })).toHaveAttribute("aria-pressed", "true");
  // O modelo da lista deixa de levar a marca: só um é o escolhido da conversa.
  expect(marked()).toEqual(["Bonsai 2 9B, 2,6 GB"]);
  // O que falta instalar não se escolhe.
  expect(within(group).getByRole("button", { name: "Qwen3.5-9B, 2,6 GB, para baixar" })).toHaveAttribute("aria-disabled", "true");

  // Reaberta, a folha volta à aba do modelo do computador.
  closeSheet();
  openPanel();
  await waitFor(() => expect(currentTab()).toMatch(/^Computador,/));
  closeSheet();
  ask("Quanto é 2 + 2?");
  await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname.endsWith("/turns"))).toBe(true));
  const turn = api.calls.find((call) => call.method === "POST" && call.pathname.endsWith("/turns"));
  expect(turn?.body).toMatchObject({ modelId: "bonsai-2-9b", message: "Quanto é 2 + 2?" });
  expect(modelPosts()).toHaveLength(0);
});

test("no seletor da conversa o modelo de um computador desligado fica à vista, sem como escolher, e diz por quê", async () => {
  serveComputers(machineFixture({ online: false, models: READY }));
  render(<Harness />);
  await choiceReady();
  openPanel();
  const group = await computerTab();
  for (const item of within(group).getAllByRole("button", { name: / GB, / })) {
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item.getAttribute("aria-label")).toMatch(/Desligado: abra o app Candeia nele para usar este modelo\.|para baixar$/);
  }
  fireEvent.click(within(group).getAllByRole("button")[0] as HTMLElement);
  expect(marked()).not.toContain("Bonsai 2 9B, 2,6 GB, desligado");
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);
});

test("no seletor da conversa o modelo salvo no computador vai aos favoritos, e de lá se escolhe", async () => {
  serveComputers(machineFixture({ models: READY }));
  render(<Harness />);
  await choiceReady();
  openPanel();
  const group = await computerTab();
  // Só o que está salvo tem estrela: o que falta baixar não.
  expect(within(group).getAllByRole("button", { name: /^Favoritar/ })).toHaveLength(2);
  const star = within(group).getByRole("button", { name: "Favoritar: Bonsai 2 9B" });
  fireEvent.click(star);
  expect(star).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(tab("Favoritos"));
  expect(currentTab()).toBe("Favoritos, 1 modelo");
  const favorites = block("Favoritos");
  expect(within(favorites).queryByText(/estrela/)).not.toBeInTheDocument();
  fireEvent.click(within(favorites).getByRole("button", { name: "Bonsai 2 9B, 2,6 GB" }));
  expect(marked()).toEqual(["Bonsai 2 9B, 2,6 GB"]);

  // Reaberta, a folha volta aos favoritos, onde o modelo da conversa está.
  closeSheet();
  openPanel();
  await waitFor(() => expect(marked()).toEqual(["Bonsai 2 9B, 2,6 GB"]));
  expect(currentTab()).toBe("Favoritos, 1 modelo");
  fireEvent.click(within(block("Favoritos")).getByRole("button", { name: "Tirar dos favoritos: Bonsai 2 9B" }));
  expect(currentTab()).toBe("Favoritos, 0 modelos");
});

test("a busca nas abas Computador e Favoritos acha os modelos do computador, e o Enter escolhe", async () => {
  serveComputers(machineFixture({ models: READY }));
  render(<Harness />);
  await choiceReady();
  openPanel();
  const group = await computerTab();
  fireEvent.click(within(group).getByRole("button", { name: "Favoritar: Bonsai 2 9B" }));

  fireEvent.change(search(), { target: { value: "gemma" } });
  expect(rows()).toEqual(["Resultados: Gemma 4 E4B, 4,6 GB"]);
  fireEvent.click(tab("Favoritos"));
  expect(rows()).toEqual([]);
  fireEvent.change(search(), { target: { value: "bonsai" } });
  expect(rows()).toEqual(["Resultados: Bonsai 2 9B, 2,6 GB"]);
  fireEvent.keyDown(search(), { key: "Enter" });
  expect(search()).toHaveValue("");
  expect(currentTab()).toBe("Favoritos, 1 modelo");
  expect(marked()).toEqual(["Bonsai 2 9B, 2,6 GB"]);
});
