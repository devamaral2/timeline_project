import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { FreeUsageDto, ModelOptionsDto, PersonAgentsDto } from "@repo/contracts";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { availableSkillFixture, personAgentsArea, personAgentsFixture, type SkillSourcesSeed, storedPersonAgents } from "@/test/fake-api/person-agents";
import { providerFixture, providerKeyFixture, providersArea, type ProvidersSeed } from "@/test/fake-api/providers";
import { requestsArea } from "@/test/fake-api/requests";
import { AgentsScreen } from "./agents-screen";

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

const examples: PersonAgentsDto["examples"] = [
  { name: "Finanças", icon: "wallet", when: "Contas, gastos e orçamento do mês", how: "Mostre os valores em reais e avise o que vence primeiro.", access: "organizador" },
  { name: "Viagens", icon: "plane", when: "Roteiros, passagens e hospedagem", how: "Compare pelo menos três opções.", access: "researcher" },
];

interface Open {
  agents?: Partial<PersonAgentsDto>;
  modelOptions?: ModelOptionsDto;
  model?: "on" | "off";
  /** O modelo padrão, no topo; sem ele nem uso grátis, o cartão convida a escolher. */
  providers?: ProvidersSeed;
  freeUsage?: FreeUsageDto;
  /** O que há em cada repositório do GitHub. */
  sources?: SkillSourcesSeed;
  /** Repete os efeitos de quem acaba de montar, como o servidor de desenvolvimento. */
  strict?: boolean;
}

async function open({ agents, modelOptions, model = "on", providers, freeUsage, sources, strict = false }: Open = {}) {
  api = createFakeApi({
    areas: [
      requestsArea({ model, ...(modelOptions ? { modelOptions } : {}), ...(freeUsage ? { freeUsage } : {}) }),
      providersArea(providers),
      personAgentsArea(personAgentsFixture({ examples, ...agents }), sources),
    ],
  });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<AgentsScreen userId="user-1" />, strict ? { wrapper: StrictMode } : {});
  await screen.findByRole("button", { name: /^Roteador\./ });
}

afterEach(() => setReadOnly(false));
beforeEach(() => {
  net.authedFetch.mockReset();
});

const stored = () => storedPersonAgents(api.store, personAgentsFixture({ examples }));
const writes = () => api.calls.filter((call) => call.method !== "GET");
const agentRow = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\. `) });
const receivers = () => within(screen.getByRole("list", { name: "Agentes que recebem pedidos" })).getAllByRole("button").map((item) => item.getAttribute("aria-label"));
const sheet = () => screen.queryByRole("dialog", { name: /^(Novo|Editar) agente$/ });
const form = () => screen.getByRole("dialog", { name: /^(Novo|Editar) agente$/ });
const nameField = () => within(form()).getByRole("textbox", { name: "Nome" });
const whenField = () => within(form()).getByRole("textbox", { name: "Quando usar" });
const howField = () => within(form()).getByRole("textbox", { name: "Como trabalhar (opcional)" });
const write = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(within(form()).getByRole("button", { name }));
const key = (name: string, options: { shiftKey?: boolean } = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });
const notice = () => screen.getByRole("status").textContent;
const alertdialog = () => screen.queryByRole("alertdialog");
/** Como o navegador: o botão tocado fica com o foco. */
function tap(button: HTMLElement) {
  button.focus();
  fireEvent.click(button);
}

function newAgent() {
  fireEvent.click(screen.getByRole("button", { name: "Criar agente" }));
}

test("mostra o Roteador no topo, quem recebe pedidos, quem trabalha por trás e o modelo de cada um", async () => {
  const fixture = personAgentsFixture();
  await open({
    agents: {
      router: { model: null, status: "app", providers: ["openrouter"] },
      agents: fixture.agents.map((agent) => (agent.id === "ag-programmer" ? { ...agent, model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } } : agent)),
    },
  });

  expect(screen.getByRole("heading", { level: 1, name: "Agentes" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Voltar" })).toHaveAttribute("href", "/user-1");
  expect(agentRow("Roteador")).toHaveAccessibleName("Roteador. Escolhe quem faz cada pedido. Modelo: Modelo do app. Trocar o modelo");
  await waitFor(() => expect(receivers()).toEqual([
    "Programador. Escrever, corrigir e explicar código. Modelo: Opus 5.5. Editar",
    "Pesquisador. Buscar e comparar na internet. Modelo: Igual à conversa. Editar",
    "Revisor. Conferir um trabalho pronto. Modelo: Igual à conversa. Editar",
  ]));
  const behind = screen.getByRole("region", { name: "Trabalham por trás" });
  expect(within(behind).getByRole("button", { name: /^Verificador\./ })).toHaveAccessibleName("Verificador. Confere o que vem da internet. Modelo: Modelo do app. Editar");
  expect(within(behind).getByRole("button", { name: /^Subagente\./ })).toBeInTheDocument();
});

test("a tela começa com o foco no voltar", async () => {
  await open();

  expect(screen.getByRole("link", { name: "Voltar" })).toHaveFocus();
});

test("um exemplo preenche a ficha, e o agente criado aparece sem recarregar, com o foco nele", async () => {
  await open();
  newAgent();

  expect(within(form()).getByRole("heading", { level: 2 })).toHaveTextContent("Novo agente");
  press("Finanças");
  expect(nameField()).toHaveValue("Finanças");
  expect(whenField()).toHaveValue("Contas, gastos e orçamento do mês");
  expect(howField()).toHaveValue("Mostre os valores em reais e avise o que vence primeiro.");
  expect(within(form()).getByRole("button", { name: "Finanças" })).toHaveAttribute("aria-pressed", "true");
  expect(permissions()).toEqual({
    "Criar e editar itens do app": true, "Apagar itens do app": false, "Consultar itens do app": true, "Consultar a internet": false, "Arquivos do container": false,
  });
  expect(within(form()).getByRole("button", { name: "Trocar o ícone, agora: Carteira" })).toBeInTheDocument();
  press("Criar agente");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  expect(writes().map((call) => [call.method, call.pathname, call.body])).toEqual([["POST", "/api/ai/agents", {
    name: "Finanças", icon: "wallet", when: "Contas, gastos e orçamento do mês",
    how: "Mostre os valores em reais e avise o que vence primeiro.", access: "organizador", features: null, skills: [], programs: null,
  }]]);
  await waitFor(() => expect(agentRow("Finanças")).toHaveFocus());
  expect(receivers()).toHaveLength(4);
  expect(notice()).toBe("Finanças criado.");
});

test("os erros de nome e de \"Quando usar\" aparecem no campo, o foco vai ao primeiro e digitar os apaga", async () => {
  await open();
  newAgent();
  press("Criar agente");

  expect(nameField()).toHaveAccessibleDescription("Dê um nome ao agente.");
  expect(nameField()).toHaveAttribute("aria-invalid", "true");
  expect(whenField()).toHaveAccessibleDescription("O roteador lê isto para saber que pedidos são deste agente. Diga quando usar, para o roteador saber escolher.");
  expect(nameField()).toHaveFocus();

  write(nameField(), "  programádor ");
  expect(nameField()).not.toHaveAttribute("aria-invalid");
  expect(screen.queryByText("Dê um nome ao agente.")).not.toBeInTheDocument();
  press("Criar agente");
  expect(nameField()).toHaveAccessibleDescription("Já existe um agente com esse nome.");

  write(nameField(), "Jardim");
  press("Criar agente");
  expect(whenField()).toHaveFocus();
  write(whenField(), "Plantas");
  expect(screen.queryByText("Diga quando usar, para o roteador saber escolher.")).not.toBeInTheDocument();
  expect(writes()).toEqual([]);
});

test("a recusa do servidor aparece no campo, e o que foi escrito fica", async () => {
  await open();
  newAgent();
  write(nameField(), "Jardim");
  write(whenField(), "Plantas");
  write(howField(), "Regue pouco.");

  api.failNext("POST", "/api/ai/agents", 409, "agent_name_taken");
  press("Criar agente");
  await waitFor(() => expect(nameField()).toHaveAccessibleDescription("Já existe um agente com esse nome."));
  expect(nameField()).toHaveFocus();

  write(nameField(), "Horta");
  api.failNext("POST", "/api/ai/agents", 500);
  press("Criar agente");
  expect(await within(form()).findByRole("alert")).toHaveTextContent("Não deu para salvar. Tente de novo.");
  expect(nameField()).toHaveValue("Horta");
  expect(whenField()).toHaveValue("Plantas");
  expect(howField()).toHaveValue("Regue pouco.");

  api.failNext("POST", "/api/ai/agents", 400, "sensitive_data", "Não envie senhas nem chaves.");
  press("Criar agente");
  await waitFor(() => expect(within(form()).getByRole("alert")).toHaveTextContent("Não envie senhas nem chaves."));
});

test("editar grava só o que a ficha tem, sem mexer no modelo, e a linha muda na hora", async () => {
  await open();
  tap(agentRow("Revisor"));

  expect(within(form()).getByRole("heading", { level: 2 })).toHaveTextContent("Editar agente");
  expect(within(form()).queryByText("Comece de um exemplo")).not.toBeInTheDocument();
  write(nameField(), "Crítico");
  fireEvent.click(toggle("Consultar a internet"));
  press("Trocar o ícone, agora: Óculos");
  const grid = within(form()).getByRole("group", { name: "Ícone do agente" });
  expect(within(grid).getAllByRole("button")).toHaveLength(24);
  fireEvent.click(within(grid).getByRole("button", { name: "Balança" }));
  expect(within(form()).queryByRole("group", { name: "Ícone do agente" })).not.toBeInTheDocument();
  expect(within(form()).getByRole("button", { name: "Trocar o ícone, agora: Balança" })).toHaveFocus();
  press("Salvar");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  expect(writes().map((call) => [call.method, call.pathname, call.body])).toEqual([["PATCH", "/api/ai/agents/ag-reviewer", {
    name: "Crítico", icon: "scale", when: "Conferir um trabalho pronto", how: "", access: "researcher", features: null, skills: [], programs: null,
  }]]);
  expect(agentRow("Crítico")).toHaveFocus();
  expect(notice()).toBe("Crítico salvo.");
});

test("o modelo escolhido pela ficha só vale ao salvar, e fechar descarta tudo", async () => {
  await open();
  tap(agentRow("Revisor"));
  const trigger = () => within(form()).getByRole("button", { name: /^Trocar o modelo, agora:/ });
  expect(trigger()).toHaveAccessibleName("Trocar o modelo, agora: Igual à conversa");

  fireEvent.click(trigger());
  const picker = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  fireEvent.click(within(within(picker).getByRole("group", { name: "Anthropic" })).getByRole("button", { name: "Opus 5.5" }));
  fireEvent.click(within(picker).getByRole("button", { name: "Fechar" }));

  expect(trigger()).toHaveAccessibleName("Trocar o modelo, agora: Opus 5.5");
  expect(trigger()).toHaveTextContent("· Anthropic");
  expect(writes()).toEqual([]);
  press("Fechar a ficha");
  expect(sheet()).not.toBeInTheDocument();
  expect(agentRow("Revisor")).toHaveFocus();
  expect(agentRow("Revisor")).toHaveAccessibleName(/Modelo: Igual à conversa/);
  expect(writes()).toEqual([]);

  tap(agentRow("Revisor"));
  expect(trigger()).toHaveAccessibleName("Trocar o modelo, agora: Igual à conversa");
  fireEvent.click(trigger());
  const again = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  fireEvent.click(within(within(again).getByRole("group", { name: "Anthropic" })).getByRole("button", { name: "Opus 5.5" }));
  fireEvent.click(within(again).getByRole("button", { name: "Fechar" }));
  press("Salvar");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  expect(stored().agents.find((agent) => agent.id === "ag-reviewer")?.model).toMatchObject({ provider: "anthropic", model: "claude-opus-5-5" });
  expect(agentRow("Revisor")).toHaveAccessibleName(/Modelo: Opus 5\.5/);
});

test("sem modelos para oferecer, o seletor não trava a ficha, que diz por quê e segue salvando", async () => {
  await open({ model: "off" });
  tap(agentRow("Revisor"));
  fireEvent.click(within(form()).getByRole("button", { name: /^Trocar o modelo/ }));

  expect(await within(form()).findByText("Não deu para abrir os modelos. Confira se há um serviço ligado e tente de novo.")).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Escolha do modelo" })).not.toBeInTheDocument();
  press("Salvar");
  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
});

test("o Verificador mostra só nome, ícone e modelo, e o Subagente não tem quando usar nem acesso", async () => {
  await open();
  tap(agentRow("Verificador"));
  expect(within(form()).getByText("Confere sozinho tudo que vem da internet, antes de os outros agentes lerem. Não recebe pedidos, então o roteador não o escolhe.")).toBeInTheDocument();
  expect(within(form()).getAllByRole("textbox")).toHaveLength(1);
  expect(within(form()).queryAllByRole("radio")).toEqual([]);
  expect(within(form()).getByText("Nenhuma ferramenta: ele só lê e confere.")).toBeInTheDocument();
  expect(within(form()).getByRole("button", { name: "Trocar o modelo, agora: Modelo do app" })).toBeInTheDocument();
  press("Fechar a ficha");

  tap(agentRow("Subagente"));
  expect(within(form()).getByText("Os outros agentes chamam este quando precisam de ajuda. Não recebe pedidos, então o roteador não o escolhe.")).toBeInTheDocument();
  expect(within(form()).queryByRole("textbox", { name: "Quando usar" })).not.toBeInTheDocument();
  expect(howField()).toBeInTheDocument();
  expect(within(form()).queryAllByRole("radio")).toEqual([]);
  expect(within(form()).getByText("Só lê páginas da internet, e só quando o agente que o chamou também pode.")).toBeInTheDocument();
});

const groupButton = (name: string) => within(form()).getByRole("button", { name: new RegExp(`^${name}`) });
const toggle = (name: string) => within(form()).getByRole("switch", { name });
const panel = () => screen.getByRole("dialog", { name: "O que pode usar" });
const closed = () => expect(screen.queryByRole("dialog", { name: "O que pode usar" })).not.toBeInTheDocument();
/** As linhas da ficha, uma por tipo, com a conta de cada uma. */
const kinds = () => within(within(form()).getByRole("region", { name: "Um por um" })).getAllByRole("button").map((button) => button.textContent);
const kindRow = (name: string) => within(within(form()).getByRole("region", { name: "Um por um" })).getByRole("button", { name: new RegExp(`^${name}`) });
/** Abre o painel na aba de um tipo; com ele aberto, troca de aba. */
function openTab(name: string) {
  const tab = screen.queryByRole("tab", { name: new RegExp(`^${name}`) });
  tap(tab ?? kindRow(name));
}
const back = () => press("Voltar para o agente");
const search = () => within(panel()).getByRole("searchbox", { name: "Buscar em tudo" });
const listed = () => within(panel()).getAllByRole("switch").map((item) => document.getElementById(item.getAttribute("aria-labelledby") ?? "")?.textContent);
/** As permissões, com o painel fechado. */
const permissions = () =>
  Object.fromEntries(within(within(form()).getByRole("group", { name: "O que pode usar" })).getAllByRole("switch").map((item) => [document.getElementById(item.getAttribute("aria-labelledby") ?? "")?.textContent, item.getAttribute("aria-checked") === "true"]));

test("cada permissão liga e desliga sozinha: arquivos sem internet, e apagar só quando a pessoa liga", async () => {
  await open();
  tap(agentRow("Programador"));
  expect(permissions()).toMatchObject({ "Apagar itens do app": false, "Consultar a internet": true, "Arquivos do container": true });

  fireEvent.click(toggle("Consultar a internet"));
  fireEvent.click(toggle("Apagar itens do app"));
  expect(permissions()).toEqual({
    "Criar e editar itens do app": true, "Apagar itens do app": true, "Consultar itens do app": true, "Consultar a internet": false, "Arquivos do container": true,
  });
  openTab("Ferramentas");
  expect(groupButton("Internet")).toHaveTextContent("Nada ligado");
  expect(groupButton("Computador")).toHaveTextContent("4 de 5");
  back();
  press("Salvar");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  const saved = stored().agents.find((agent) => agent.id === "ag-programmer");
  expect(saved?.access).toBe("coder");
  expect(saved?.features).toEqual(expect.arrayContaining(["app.delete", "app.read", "app.tasks", "computer.terminal"]));
  for (const id of ["web.read", "mcp.exa", "mcp.github", "computer.browser"]) expect(saved?.features).not.toContain(id);
  tap(agentRow("Programador"));
  expect(permissions()).toMatchObject({ "Apagar itens do app": true, "Consultar a internet": false });
});

test("a ficha mostra o que o acesso oferece, e o que a pessoa desliga vai no pedido e volta ao reabrir", async () => {
  await open();
  tap(agentRow("Pesquisador"));

  // Uma linha por tipo: a ferramenta do app não se mistura com o servidor MCP nem com a skill.
  expect(kinds()).toEqual(["SkillsTudo ligado", "MCPTudo ligado", "FerramentasTudo ligado", "ComandosTudo ligado"]);
  openTab("Ferramentas");
  expect(within(panel()).getByRole("heading", { level: 3 })).toHaveTextContent("Pesquisador");
  expect(within(panel()).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["Skills, Tudo ligado", "MCP, Tudo ligado", "Ferramentas, Tudo ligado", "Comandos, Tudo ligado"]);
  expect(groupButton("App")).toHaveAttribute("aria-expanded", "false");
  expect(within(panel()).queryByRole("button", { name: /^Computador/ })).not.toBeInTheDocument();
  // O grupo sozinho na aba já vem aberto.
  openTab("MCP");
  expect(listed()).toEqual(["exa", "context7", "firecrawl"]);
  expect(toggle("exa")).toHaveAccessibleDescription("Web search (Exa) with domain, date and category filters, and page reading as markdown. #busca #páginas");
  fireEvent.click(toggle("exa"));
  expect(toggle("exa")).not.toBeChecked();
  expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("MCP, 2 de 3");
  openTab("Comandos");
  fireEvent.click(within(panel()).getByRole("button", { name: "Desligar tudo" }));
  expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Comandos, Nada ligado");
  fireEvent.click(within(panel()).getByRole("button", { name: "Ligar tudo" }));
  fireEvent.click(toggle("/email"));
  // Voltar fecha o painel, com o foco na linha da aba que estava aberta.
  back();
  closed();
  await waitFor(() => expect(kindRow("Comandos")).toHaveFocus());
  expect(kinds()).toEqual(["SkillsTudo ligado", "MCP2 de 3", "FerramentasTudo ligado", "Comandos1 de 2"]);
  press("Salvar");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  const saved = stored().agents.find((agent) => agent.id === "ag-researcher");
  expect(saved?.features).not.toContain("mcp.exa");
  expect(saved?.features).not.toContain("command.email");
  expect(saved?.features).toEqual(expect.arrayContaining(["app.read", "mcp.context7", "command.compact"]));

  tap(agentRow("Pesquisador"));
  openTab("MCP");
  expect(toggle("exa")).not.toBeChecked();
});

test("as skills se dividem pelo assunto, e uma tag mostra só o que a tem; Ligar tudo vale só para isso", async () => {
  await open();
  tap(agentRow("Programador"));
  openTab("Skills");
  expect(within(panel()).getAllByRole("button", { expanded: false }).map((button) => button.textContent)).toEqual([
    "InternetTudo ligado", "ComputadorTudo ligado", "CódigoTudo ligado", "PlanejarTudo ligado", "ConversaTudo ligado",
  ]);
  const tag = (name: string) => within(within(panel()).getByRole("group", { name: "Tags" })).getByRole("button", { name });
  fireEvent.click(tag("#github"));
  expect(tag("#github")).toHaveAttribute("aria-pressed", "true");
  expect(listed()).toEqual(["code-review", "pr", "triage"]);
  expect(within(panel()).queryByRole("button", { name: "Criar skill" })).not.toBeInTheDocument();
  fireEvent.click(within(panel()).getByRole("button", { name: "Desligar tudo" }));
  expect(toggle("pr")).not.toBeChecked();
  expect(toggle("triage")).toBeChecked();
  expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("Skills, 23 de 25");

  // Outra aba começa sem a tag; tocar nela de novo também a tira.
  openTab("Ferramentas");
  expect(within(panel()).queryAllByRole("button", { pressed: true })).toEqual([]);
  openTab("Skills");
  fireEvent.click(tag("#docs"));
  fireEvent.click(tag("#docs"));
  expect(within(panel()).getByRole("button", { name: "Criar skill" })).toBeInTheDocument();
});

test("a busca olha todas as abas, liga e desliga ali mesmo, e o Escape a limpa antes de fechar o painel", async () => {
  await open();
  tap(agentRow("Programador"));
  openTab("MCP");
  write(search(), "github");
  expect(within(panel()).queryByRole("tablist")).not.toBeInTheDocument();
  expect(within(panel()).getByText("4 resultados")).toHaveAttribute("role", "status");
  expect(within(panel()).getAllByRole("region").map((section) => within(section).getByRole("heading").textContent)).toEqual(["Skills", "MCP"]);
  expect(listed()).toEqual(["code-review", "pr", "triage", "github"]);
  fireEvent.click(toggle("github"));
  expect(toggle("github")).not.toBeChecked();

  write(search(), "nada parecido");
  expect(within(panel()).getByText("Nada com “nada parecido”.")).toBeInTheDocument();
  expect(within(panel()).getByText("A busca só vê o que as permissões deste agente oferecem.")).toBeInTheDocument();
  fireEvent.click(within(panel()).getByRole("button", { name: "Limpar a busca" }));
  expect(search()).toHaveFocus();
  write(search(), "tdd");
  search().focus();
  key("Escape");
  expect(search()).toHaveValue("");
  expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName("MCP, 4 de 5");
  key("Escape");
  closed();
  await waitFor(() => expect(kindRow("MCP")).toHaveFocus());
  key("Escape");
  expect(sheet()).not.toBeInTheDocument();
  expect(writes()).toEqual([]);
});

test("abre o AGENTS.md do agente, com o que está escrito na ficha, e todos os arquivos de uma skill", async () => {
  await open();
  tap(agentRow("Programador"));
  write(howField(), "Responda curto.");
  const opener = within(form()).getByRole("button", { name: "Abrir o AGENTS.md" });
  tap(opener);

  const agentFile = screen.getByRole("dialog", { name: "AGENTS.md" });
  expect(await within(agentFile).findByRole("heading", { name: "Papel: coder" })).toBeInTheDocument();
  expect(agentFile).toHaveTextContent('Neste pedido você é o agente "Programador"');
  expect(agentFile).toHaveTextContent("Responda curto.");
  // O Escape volta para a ficha, com o foco em quem abriu e o rascunho intacto.
  key("Escape");
  expect(screen.queryByRole("dialog", { name: "AGENTS.md" })).not.toBeInTheDocument();
  await waitFor(() => expect(opener).toHaveFocus());
  expect(howField()).toHaveValue("Responda curto.");

  openTab("Skills");
  press(/^Código/);
  press("Ver os arquivos de tdd");
  expect(toggle("tdd")).toBeChecked();
  const files = screen.getByRole("dialog", { name: "tdd" });
  expect(await within(files).findByRole("heading", { name: "TDD" })).toBeInTheDocument();
  expect(within(files).queryByText(/echo oi/)).not.toBeInTheDocument();
  fireEvent.click(within(files).getByRole("button", { name: "scripts/run.sh" }));
  expect(within(files).getByText(/echo oi/)).toBeInTheDocument();
  fireEvent.click(within(files).getByRole("button", { name: "Voltar" }));

  // A que falha diz isso e deixa tentar de novo.
  press("Ver os arquivos de diagnosing-bugs");
  expect(await screen.findByText("Não deu para abrir os arquivos.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
});

test("o markdown de uma skill abre formatado, com o texto bruto a um toque, e o script fica como está", async () => {
  await open();
  tap(agentRow("Programador"));
  openTab("Skills");
  press(/^Código/);
  press("Ver os arquivos de tdd");
  const files = screen.getByRole("dialog", { name: "tdd" });
  expect(await within(files).findByRole("heading", { name: "TDD" })).toBeInTheDocument();
  // O cabeçalho fica à parte do texto, sem as aspas do YAML.
  expect(within(files).getByRole("group", { name: "Sumário do arquivo" })).toHaveTextContent('description: Escreva o teste "antes".');
  fireEvent.click(within(files).getByRole("button", { name: "scripts/run.sh" }));
  expect(within(files).getByText(/# roda/).tagName).toBe("PRE");

  fireEvent.click(within(files).getByRole("button", { name: "Texto bruto" }));
  expect(within(files).queryByRole("heading", { name: "TDD" })).not.toBeInTheDocument();
  expect(within(files).getByText(/^--- name: tdd/).tagName).toBe("PRE");
  fireEvent.click(within(files).getByRole("button", { name: "Markdown" }));
  expect(within(files).getByRole("heading", { name: "TDD" })).toBeInTheDocument();
});

test("um link para outro arquivo da skill o abre na ficha, e um que não leva a nenhum fica como texto", async () => {
  await open();
  tap(agentRow("Programador"));
  write(howField(), "Responda curto.");
  openTab("Skills");
  press(/^Código/);
  press("Ver os arquivos de tdd");
  const files = screen.getByRole("dialog", { name: "tdd" });
  fireEvent.click(await within(files).findByRole("button", { name: "bons testes" }));
  expect(within(files).getByRole("heading", { name: "Bons testes" })).toBeInTheDocument();
  const cited = within(files).getByRole("button", { name: "tests.md" });
  expect(cited).toHaveAttribute("aria-expanded", "true");
  expect(cited).toHaveFocus();
  // O de fora abre em outra aba; o caminho sem arquivo não é link nem botão, e nada tira a pessoa da ficha.
  expect(within(files).getByRole("link", { name: "guia" })).toHaveAttribute("target", "_blank");
  expect(within(files).getAllByRole("link")).toHaveLength(1);
  expect(within(files).getByText("outro").tagName).toBe("SPAN");
  fireEvent.click(within(files).getByRole("button", { name: "Voltar" }));
  expect(panel()).toBeInTheDocument();
  expect(howField()).toHaveValue("Responda curto.");
});

test("instalar uma skill do GitHub a liga no agente aberto, e ela só vale nos outros quando a pessoa a ligar", async () => {
  await open({ sources: { "dono/skills": [availableSkillFixture("pdf"), availableSkillFixture("tdd", { state: "app" }), availableSkillFixture("planilhas", { needsComputer: true })] } });
  tap(agentRow("Revisor"));
  openTab("Skills");
  expect(toggle("grilling")).toBeChecked();
  expect(toggle("to-questionnaire")).toHaveAccessibleDescription("Turn a decision you can't fully answer into a questionnaire for someone else to fill in. #perguntas · Só se você pedir");
  press("Instalar skill");
  const installer = () => screen.getByRole("dialog", { name: "Instalar skill" });
  const source = () => within(installer()).getByRole("textbox", { name: "Repositório no GitHub" });
  expect(source()).toHaveFocus();

  write(source(), "dono/nada");
  fireEvent.submit(source());
  expect(await within(installer()).findByRole("alert")).toHaveTextContent("Não achei esse repositório.");
  write(source(), "dono/skills");
  fireEvent.submit(source());
  const pdf = await within(installer()).findByRole("button", { name: "Instalar pdf" });
  expect(within(installer()).queryByRole("alert")).not.toBeInTheDocument();
  expect(within(installer()).getByRole("link", { name: "Ler pdf no GitHub" })).toHaveAttribute("href", expect.stringContaining("https://github.com/dono/skills/blob/"));
  expect(within(installer()).queryByRole("button", { name: "Instalar tdd" })).not.toBeInTheDocument();
  fireEvent.click(pdf);
  expect(await within(installer()).findByText("pdf instalada e ligada neste agente. Salve o agente para valer.")).toBeInTheDocument();
  expect(within(installer()).queryByRole("button", { name: "Instalar pdf" })).not.toBeInTheDocument();
  fireEvent.click(within(installer()).getByRole("button", { name: "Instalar planilhas" }));
  expect(await within(installer()).findByText(/planilhas instalada\. Ela traz programas/)).toBeInTheDocument();

  // O Escape volta para o painel, que continua aberto.
  key("Escape");
  expect(screen.queryByRole("dialog", { name: "Instalar skill" })).not.toBeInTheDocument();
  expect(toggle("pdf")).toBeChecked();
  expect(within(form()).queryByRole("switch", { name: "planilhas" })).not.toBeInTheDocument();
  back();
  press("Salvar");
  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  const pdfId = stored().skills.find((skill) => skill.name === "pdf")?.id;
  expect(stored().agents.find((agent) => agent.id === "ag-reviewer")).toMatchObject({ features: null, skills: [pdfId] });

  tap(agentRow("Pesquisador"));
  openTab("Skills");
  expect(toggle("pdf")).not.toBeChecked();
});

test("remover uma skill pergunta antes e a tira de todos os agentes", async () => {
  const { path: _path, state: _state, ...texts } = availableSkillFixture("pdf");
  const agents = personAgentsFixture().agents.map((agent) => (agent.id === "ag-reviewer" ? { ...agent, skills: ["sk-1"] } : agent));
  await open({ agents: { agents, skills: [{ id: "sk-1", source: "dono/skills", ...texts }] } });
  tap(agentRow("Revisor"));
  openTab("Skills");
  expect(toggle("pdf")).toBeChecked();
  press("Instalar skill");
  const installer = screen.getByRole("dialog", { name: "Instalar skill" });
  fireEvent.click(within(installer).getByRole("button", { name: "Remover pdf" }));
  expect(writes()).toEqual([]);
  fireEvent.click(within(within(installer).getByRole("group", { name: "Remover pdf de todos os agentes?" })).getByRole("button", { name: "Remover" }));

  expect(await within(installer).findByText("pdf removida.")).toBeInTheDocument();
  fireEvent.click(within(installer).getByRole("button", { name: "Voltar" }));
  expect(within(form()).queryByRole("switch", { name: "pdf" })).not.toBeInTheDocument();
  expect(stored().agents.flatMap((agent) => agent.skills)).toEqual([]);
});

describe("criar skill", () => {
  const writer = () => screen.getByRole("dialog", { name: /^(Criar|Editar) skill$/ });
  const inWriter = (name: string) => within(writer()).getByRole("textbox", { name });
  const pressWriter = (name: string) => tap(within(writer()).getByRole("button", { name }));
  /** Abre a ficha do Revisor com as skills à mostra. */
  async function openSkills() {
    await open();
    tap(agentRow("Revisor"));
    openTab("Skills");
  }
  function fill({ name = "Notas da Versão", description = "Use quando eu pedir: o que mudou", instructions = "# Passos\n\n1. Leia os commits." } = {}) {
    write(inWriter("Nome"), name);
    write(inWriter("Descrição"), description);
    write(inWriter("Instruções"), instructions);
  }
  async function create() {
    tap(within(form()).getByRole("button", { name: "Criar skill" }));
    fill();
    pressWriter("Criar skill");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Criar skill" })).not.toBeInTheDocument());
  }

  test("o que falta aparece de uma vez, com o foco no primeiro, e nada vai ao servidor", async () => {
    await openSkills();
    tap(within(form()).getByRole("button", { name: "Criar skill" }));
    expect(inWriter("Nome")).toHaveFocus();
    pressWriter("Criar skill");

    expect(inWriter("Nome")).toHaveAccessibleDescription("Escreva o nome.");
    expect(inWriter("Descrição")).toHaveAccessibleDescription("O agente lê isto para saber quando usar a skill. Escreva quando o agente deve usar a skill.");
    expect(inWriter("Instruções")).toHaveAccessibleDescription(/Escreva o que o agente faz com esta skill\.$/);
    expect(inWriter("Nome")).toHaveFocus();
    // O nome de uma skill do app já está em uso.
    fill({ name: "TDD" });
    pressWriter("Criar skill");
    expect(inWriter("Nome")).toHaveAccessibleDescription("tdd já existe. Escolha outro nome.");
    expect(inWriter("Descrição")).not.toHaveAttribute("aria-invalid");
    expect(writes()).toEqual([]);
  });

  test("a criada entra ligada no agente aberto, e só salvar a dá a ele", async () => {
    await openSkills();
    await create();

    expect(within(form()).getByText("notas-da-versao criada e ligada neste agente. Salve o agente para valer.")).toBeInTheDocument();
    expect(toggle("notas-da-versao")).toBeChecked();
    expect(toggle("notas-da-versao")).toHaveAccessibleDescription("Use quando eu pedir: o que mudou Criada por você");
    await waitFor(() => expect(within(form()).getByRole("button", { name: "Criar skill" })).toHaveFocus());
    expect(stored().agents.flatMap((agent) => agent.skills)).toEqual([]);
    // Ela não vem de um repositório: não aparece entre as instaladas.
    press("Instalar skill");
    expect(within(screen.getByRole("dialog", { name: "Instalar skill" })).queryByText("notas-da-versao")).not.toBeInTheDocument();
    key("Escape");
    back();
    press("Salvar");
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(stored().agents.find((agent) => agent.id === "ag-reviewer")?.skills).toEqual([stored().skills[0]?.id]);
  });

  test("o texto pronto aparece formatado, e voltar dele ou da tela não perde o que foi escrito", async () => {
    await openSkills();
    const opener = within(form()).getByRole("button", { name: "Criar skill" });
    tap(opener);
    expect(within(writer()).queryByRole("button", { name: "Ver pronto" })).not.toBeInTheDocument();
    fill();
    pressWriter("Ver pronto");
    expect(within(writer()).getByRole("heading", { name: "Passos" })).toBeInTheDocument();
    expect(within(writer()).getByRole("group", { name: "Sumário do arquivo" })).toHaveTextContent("name: notas-da-versaodescription: Use quando eu pedir: o que mudou");
    expect(within(writer()).queryByRole("textbox", { name: "Nome" })).not.toBeInTheDocument();

    // O Escape volta aos campos, depois ao painel.
    key("Escape");
    expect(inWriter("Nome")).toHaveValue("Notas da Versão");
    key("Escape");
    expect(screen.queryByRole("dialog", { name: "Criar skill" })).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
    tap(opener);
    expect(inWriter("Instruções")).toHaveValue("# Passos\n\n1. Leia os commits.");
    // Um erro no texto pronto traz os campos de volta.
    write(inWriter("Nome"), "nota!");
    pressWriter("Ver pronto");
    pressWriter("Criar skill");
    await waitFor(() => expect(inWriter("Nome")).toHaveFocus());
    expect(inWriter("Nome")).toHaveAccessibleDescription("Use letras, números e hífen.");
  });

  test("editar abre o texto guardado e o troca em todos os agentes; remover pergunta antes", async () => {
    await openSkills();
    await create();
    const id = stored().skills[0]?.id;
    press("Editar notas-da-versao");
    await waitFor(() => expect(inWriter("Instruções")).toHaveValue("# Passos\n\n1. Leia os commits."));
    expect(inWriter("Nome")).toHaveValue("notas-da-versao");
    write(inWriter("Nome"), "resumo");
    pressWriter("Salvar");
    expect(await within(form()).findByText("resumo mudou em todos os agentes que a usam.")).toBeInTheDocument();
    expect(stored().skills.map((skill) => [skill.id, skill.name])).toEqual([[id, "resumo"]]);
    expect(toggle("resumo")).toBeChecked();

    // Aberta de uma busca, ela some da lista ao ser removida: o painel volta para as skills e diz o que houve.
    write(search(), "resumo");
    press("Editar resumo");
    await waitFor(() => expect(inWriter("Nome")).toHaveValue("resumo"));
    pressWriter("Remover skill");
    expect(within(writer()).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    // O Escape fecha só a pergunta: a edição continua aberta.
    key("Escape");
    expect(within(writer()).getByRole("button", { name: "Remover skill" })).toHaveFocus();
    pressWriter("Remover skill");
    const question = within(writer()).getByRole("group", { name: "Remover resumo de todos os agentes? O texto se perde." });
    expect(stored().skills).toHaveLength(1);
    tap(within(question).getByRole("button", { name: "Remover" }));
    expect(await within(form()).findByText("resumo removida.")).toBeInTheDocument();
    expect(within(form()).queryByRole("switch", { name: "resumo" })).not.toBeInTheDocument();
    expect(search()).toHaveValue("");
    await waitFor(() => expect(within(panel()).getByRole("button", { name: "Criar skill" })).toHaveFocus());
    expect(stored().skills).toEqual([]);
  });

  test("a recusa do servidor fica ao lado do campo, ou no pé quando não é de um campo", async () => {
    await openSkills();
    tap(within(form()).getByRole("button", { name: "Criar skill" }));
    fill();
    api.failNext("POST", "/api/ai/skills/created", 409, "skill_name_taken");
    pressWriter("Criar skill");
    await waitFor(() => expect(inWriter("Nome")).toHaveAccessibleDescription("notas-da-versao já existe. Escolha outro nome."));
    api.failNext("POST", "/api/ai/skills/created", 400, "sensitive_data", "Parece ter uma senha no texto.");
    pressWriter("Criar skill");
    expect(await within(writer()).findByRole("alert")).toHaveTextContent("Parece ter uma senha no texto.");
    expect(inWriter("Instruções")).toHaveValue("# Passos\n\n1. Leia os commits.");

    pressWriter("Voltar");
    back();
    press("Fechar a ficha");
    expect(stored().skills).toEqual([]);
  });

  test("a que não abre para editar diz isso e deixa tentar de novo", async () => {
    await openSkills();
    await create();
    const id = stored().skills[0]?.id;
    api.failNext("GET", `/api/ai/skills/${id}/files`, 500);
    press("Editar notas-da-versao");
    expect(await within(writer()).findByText("Não deu para abrir a skill.")).toBeInTheDocument();
    pressWriter("Tentar de novo");
    await waitFor(() => expect(inWriter("Nome")).toHaveValue("notas-da-versao"));
  });
});

test("o terminal aceita qualquer programa ou só os escolhidos, e o Enter acrescenta sem salvar", async () => {
  await open({ strict: true });
  tap(agentRow("Programador"));
  openTab("Ferramentas");
  press(/^Computador/);
  expect(within(form()).getByRole("radio", { name: "Qualquer programa" })).toBeChecked();
  fireEvent.click(within(form()).getByRole("radio", { name: "Só os que eu escolher" }));
  fireEvent.click(within(form()).getByRole("button", { name: "curl" }));
  const field = () => within(form()).getByRole("textbox", { name: "Outro programa" });

  write(field(), "git push");
  fireEvent.keyDown(field(), { key: "Enter" });
  expect(field()).toHaveAccessibleDescription("Escreva só o nome do programa, sem espaços nem pastas.");
  expect(field()).toHaveFocus();
  write(field(), "docker");
  expect(field()).not.toHaveAttribute("aria-invalid");
  fireEvent.keyDown(field(), { key: "Enter" });
  expect(field()).toHaveValue("");
  expect(within(form()).getByRole("button", { name: "docker" })).toHaveAttribute("aria-pressed", "true");
  expect(writes()).toEqual([]);

  // O que ficou escrito errado abre o painel no grupo e recebe o foco ao salvar; o certo entra na lista sozinho.
  write(field(), "/bin/sh");
  back();
  expect(within(form()).queryByRole("textbox", { name: "Outro programa" })).not.toBeInTheDocument();
  press("Salvar");
  await waitFor(() => expect(field()).toHaveFocus());
  expect(field()).toHaveAccessibleDescription("Escreva só o nome do programa, sem espaços nem pastas.");
  write(field(), "terraform");
  expect(field()).toHaveValue("terraform");
  back();
  press("Salvar");
  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  const saved = stored().agents.find((agent) => agent.id === "ag-programmer");
  expect(saved).toMatchObject({ features: null, programs: expect.arrayContaining(["git", "docker", "terraform"]) });
  expect(saved?.programs).not.toContain("curl");
});

test("com o Claude (local) como modelo, a ficha avisa que as escolhas não valem para ele", async () => {
  const fixture = personAgentsFixture();
  await open({ agents: { agents: fixture.agents.map((agent) => (agent.id === "ag-programmer" ? { ...agent, model: { provider: "claude_code", model: "opus", effort: "high" } } : agent)) } });
  tap(agentRow("Revisor"));
  expect(within(form()).queryByText(/^O Claude \(local\) usa/)).not.toBeInTheDocument();
  press("Fechar a ficha");

  tap(agentRow("Programador"));
  expect(within(form()).getByText(/^O Claude \(local\) usa as ferramentas dele/)).toBeInTheDocument();
});

test("cada remoção diz o que acontece, começa em Cancelar e tira o agente sem recarregar", async () => {
  await open();
  const askRemoval = (name: string) => {
    tap(agentRow(name));
    press("Remover agente");
  };
  const note = () => alertdialog()?.querySelector("p")?.textContent;

  askRemoval("Verificador");
  expect(alertdialog()).toHaveAccessibleName("Remover Verificador?");
  expect(note()).toBe("A conferência do que vem da internet continua, com o modelo do app.");
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(within(form()).getByRole("button", { name: "Remover agente" })).toHaveFocus();
  press("Fechar a ficha");

  askRemoval("Subagente");
  expect(note()).toBe("Os outros agentes continuam pedindo ajuda, com o modelo da conversa.");
  key("Escape");
  expect(alertdialog()).not.toBeInTheDocument();
  press("Fechar a ficha");

  tap(agentRow("Revisor"));
  write(nameField(), "Outro nome");
  press("Remover agente");
  expect(alertdialog()).toHaveAccessibleName("Remover Revisor?");
  expect(note()).toBe("O roteador deixa de escolher este agente. As conversas antigas continuam.");
  expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();

  api.failNext("DELETE", "/api/ai/agents/ag-reviewer", 500);
  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  expect(await within(alertdialog() as HTMLElement).findByRole("alert")).toHaveTextContent("Não deu para remover. Tente de novo.");

  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: /^Revisor\./ })).not.toBeInTheDocument();
  expect(agentRow("Roteador")).toHaveFocus();
  expect(notice()).toBe("Agente removido: Revisor.");
});

test("um pronto removido volta como exemplo, e recriá-lo o traz de volta", async () => {
  await open();
  tap(agentRow("Revisor"));
  press("Remover agente");
  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  await waitFor(() => expect(sheet()).not.toBeInTheDocument());

  newAgent();
  const pills = () => within(form()).getAllByRole("button", { pressed: false }).map((item) => item.textContent);
  expect(pills().slice(0, 3)).toEqual(["Revisor", "Finanças", "Viagens"]);
  press("Revisor");
  press("Criar agente");

  await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  expect(writes().at(-1)?.body).toMatchObject({ origin: "reviewer", name: "Revisor" });
  expect(agentRow("Revisor")).toBeInTheDocument();
});

test("sem agentes que recebem pedidos, a tela diz que a conversa responde a tudo", async () => {
  await open({ agents: { agents: personAgentsFixture().agents.filter((agent) => agent.kind !== "receiver") } });
  expect(screen.getByText("Sem agentes, a conversa responde a tudo.")).toBeInTheDocument();
  expect(screen.queryByRole("list", { name: "Agentes que recebem pedidos" })).not.toBeInTheDocument();
});

test("o modelo do Roteador se escolhe no seletor e vale na hora", async () => {
  await open();
  tap(agentRow("Roteador"));
  const picker = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  expect(within(picker).getByRole("heading", { level: 2 })).toHaveTextContent("Modelo do roteador");
  fireEvent.click(within(within(picker).getByRole("group", { name: "OpenRouter" })).getByRole("button", { name: "Gemini 4 Neon" }));
  fireEvent.click(within(picker).getByRole("button", { name: "Fechar" }));

  await waitFor(() => expect(writes().map((call) => [call.method, call.pathname])).toEqual([["PUT", "/api/ai/router-model"]]));
  expect(agentRow("Roteador")).toHaveAccessibleName(/Modelo: Gemini 4 Neon/);
  expect(agentRow("Roteador")).toHaveFocus();
});

test("o Escape fecha uma camada por vez e o foco fica preso na ficha", async () => {
  await open();
  tap(agentRow("Revisor"));
  expect(form()).toHaveFocus();

  key("Tab", { shiftKey: true });
  expect(within(form()).getByRole("button", { name: "Salvar" })).toHaveFocus();
  key("Tab");
  expect(within(form()).getByRole("button", { name: "Fechar a ficha" })).toHaveFocus();

  press(/^Trocar o ícone/);
  press(/^Trocar o modelo/);
  const picker = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  expect(picker).toHaveFocus();
  key("Escape");
  expect(screen.queryByRole("dialog", { name: "Escolha do modelo" })).not.toBeInTheDocument();
  expect(within(form()).getByRole("group", { name: "Ícone do agente" })).toBeInTheDocument();
  key("Escape");
  expect(within(form()).queryByRole("group", { name: "Ícone do agente" })).not.toBeInTheDocument();
  expect(sheet()).toBeInTheDocument();
  key("Escape");
  expect(sheet()).not.toBeInTheDocument();
  expect(agentRow("Revisor")).toHaveFocus();
});

test("a falha de leitura oferece tentar de novo", async () => {
  api = createFakeApi({ areas: [requestsArea({ model: "on" }), personAgentsArea()] });
  net.authedFetch.mockImplementation(api.authedFetch);
  api.failNext("GET", "/api/ai/agents", 500);
  render(<AgentsScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não deu para carregar os agentes.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("button", { name: /^Roteador\./ })).toBeInTheDocument();
});

test("a visão só de leitura não lê nem muda os agentes", () => {
  setReadOnly(true);
  api = createFakeApi({ areas: [personAgentsArea()] });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<AgentsScreen userId="user-1" />);

  expect(screen.getByText("Os agentes são de quem é dono da conta. Esta é uma visão só de leitura.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Criar agente" })).not.toBeInTheDocument();
  expect(api.calls).toEqual([]);
});

// --- O modelo padrão, no topo da tela -------------------------------------------------------------------------------------

const defaultCard = () => screen.findByRole("region", { name: "Modelo padrão" });
const limited = (remaining: number): FreeUsageDto => ({ status: "limited", model: "gratis", used: 20 - remaining, limit: 20, remaining });
const anthropic = providerFixture("anthropic", "Anthropic", {
  connected: true, current: providerKeyFixture(),
  models: [
    { id: "claude-opus-5-5", name: "Opus 5.5", efforts: ["low", "medium", "high"] },
    { id: "claude-sonnet-5-5", name: "Sonnet 5.5", efforts: ["low", "medium", "high"] },
  ],
});

test("o modelo padrão fica no topo, com o saldo grátis, e Trocar abre o seletor e o muda", async () => {
  await open({
    providers: { providers: [anthropic], default: { default: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, status: "ready" } },
    freeUsage: limited(17),
  });
  const card = await defaultCard();
  expect(card).toHaveTextContent("Sonnet 5.5");
  expect(card).toHaveTextContent("Pela Anthropic, esforço médio");
  expect(screen.getByText("Restam 17 de 20 pedidos grátis.")).toBeInTheDocument();

  tap(within(card).getByRole("button", { name: "Trocar o modelo padrão" }));
  const picker = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  expect(within(picker).getByRole("heading", { name: "Modelo padrão" })).toBeInTheDocument();
  fireEvent.click(within(picker).getByRole("button", { name: "Opus 5.5" }));
  fireEvent.click(within(picker).getByRole("button", { name: "Fechar" }));

  await waitFor(async () => expect(await defaultCard()).toHaveTextContent("Opus 5.5"));
  expect(writes()).toEqual([expect.objectContaining({ pathname: "/api/ai/default-model", body: expect.objectContaining({ model: "claude-opus-5-5" }) })]);
  expect(notice()).toBe("Modelo padrão salvo: Opus 5.5 (Anthropic).");
});

test("com o grátis acabado e sem serviço ligado, o cartão avisa e leva a Provedores", async () => {
  await open({ model: "off", freeUsage: limited(0) });

  const card = await defaultCard();
  expect(card).toHaveTextContent("Os seus 20 pedidos grátis acabaram");
  expect(card).toHaveTextContent("Ligue um serviço em Provedores para continuar.");
  expect(within(card).getByRole("link", { name: "Provedores" })).toHaveAttribute("href", "/user-1/provedores");
  expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  expect(screen.queryByText(/^Restam/)).not.toBeInTheDocument();
});
