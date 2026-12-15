import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RequestDto, TaskDto } from "@repo/contracts";
import { createFakeApi } from "@/test/fake-api";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { PullToRefresh } from "@/components/shell/pull-to-refresh";
import { pullDown } from "@/test/pull-down";
import { projectFixture } from "@/test/project-fixture";
import { SWIPE_SECOND_STOP_PX, SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { setReadOnly } from "@/lib/session/read-only-store";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/tasks/new-task-forms/TagInput", () => ({ TagInput: () => null }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { TaskListScreen } = await import("./TaskListScreen");
const { SectionMenu } = await import("@/components/shell/section-menu");

/** A lista com o menu da barra inferior aberto: os filtros (as fichas e a busca) moram nele. */
function renderWithMenu() {
  render(
    <>
      <TaskListScreen userId="user-1" />
      <SectionMenu id="menu-tarefas" section="tasks" title="Tarefas" open onClose={() => {}} />
    </>,
  );
}
const menu = () => within(screen.getByRole("region", { name: "Opções de tarefas" }));
/** Liga a tela à API falsa com estes tarefas e devolve a API, para conferir a rede. */
function serve(tasks: TaskDto[], requests: RequestDto[] = []) {
  const api = createFakeApi({ areas: [tasksArea, requestsArea()], seed: { tasks, requests } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return api;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-14T10:00:00-03:00"));
  net.authedFetch.mockReset();
  push.mockReset();
  setReadOnly(false);
});

afterEach(() => {
  vi.useRealTimers();
});

const tasks: TaskDto[] = [
  taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", startedAt: "2026-09-13T00:00:00-03:00", tags: ["casa"] }),
  taskFixture({ id: "pneu", name: "Trocar o pneu", status: "reserved" }),
  taskFixture({ id: "fotos", name: "Organizar fotos da viagem", status: "reserved" }),
  taskFixture({ id: "relatorio", name: "Enviar relatório", status: "done" }),
  taskFixture({ id: "assinatura", name: "Renovar assinatura", status: "cancel" }),
];

/** Uma tarefa em cada aba, mais a longa em aberto e uma conversa de agente que nunca vira linha. */
const tabTasks: TaskDto[] = [
  taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", startedAt: "2026-09-13T00:00:00-03:00", tags: ["casa"] }),
  taskFixture({ id: "mestrado", name: "Projeto longo", status: "todo", longRunning: true }),
  taskFixture({ id: "pneu", name: "Trocar o pneu", status: "reserved" }),
  taskFixture({ id: "relatorio", name: "Enviar relatório", status: "done" }),
  taskFixture({ id: "assinatura", name: "Renovar assinatura", status: "cancel" }),
  taskFixture({ id: "almoco", name: "Almoço no escritório", kind: "meal", status: undefined, startedAt: "2026-09-14T12:30:00-03:00", estimatedFinishAt: "2026-09-14T13:30:00-03:00" }),
];
const conversation = (overrides: Partial<RequestDto> & { id: string }) => requestFixture({ kind: "chat", status: "completed", title: "Conversa", ...overrides });
const drawerConversations: RequestDto[] = [
  conversation({ id: "resposta", title: "Qual hotel prefere?", status: "waiting" }),
  conversation({ id: "guardada", title: "Resumo guardado", situation: "bookmarked" }),
  conversation({ id: "pesquisa", title: "Pesquisar voos", status: "running" }),
];

/** A aba de um status; o nome acessível dela é "Reservadas, 2". */
const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name},`) });
const countOf = (name: string) => Number(tab(name).getAttribute("aria-label")?.split(", ")[1]);
/** Abre a aba do status e devolve o painel dela: só uma aba fica aberta por vez. */
function openTab(name: string): HTMLElement {
  fireEvent.click(tab(name));
  return screen.getByRole("tabpanel");
}
const titlesOf = (name: string) => within(openTab(name)).queryAllByRole("link").map((link) => link.querySelector("[data-row-head] span")?.textContent);
/** A tela carregou: as abas estão lá. */
const loaded = () => screen.findByRole("tab", { name: /^Em aberto,/ });
const TAB_NAMES = ["Em aberto", "Reservadas", "Feitas", "Canceladas"];

test("os quatro status são abas, nesta ordem, com a contagem; entra em Em aberto, só uma fica aberta e a Sem status não está em nenhuma", async () => {
  serve(tabTasks, drawerConversations);
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  const tabs = within(screen.getByRole("tablist", { name: "Tarefas por status" })).getAllByRole("tab");
  expect(tabs.map((entry) => entry.getAttribute("aria-label"))).toEqual(["Em aberto, 2", "Reservadas, 1", "Feitas, 1", "Canceladas, 1"]);
  expect(tabs.map((entry) => entry.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
  // Nenhuma aba escreve o nome: cada uma mostra só o glifo e a contagem, e o nome vai no rótulo.
  expect(tabs.map((entry) => entry.textContent)).toEqual(["2", "1", "1", "1"]);
  expect(tabs.every((entry) => entry.querySelector("svg"))).toBe(true);
  // Cada coluna tem a cor do status dela, e só a aberta está aberta (`--a`); o fio está sob a primeira.
  expect(tabs.map((entry) => entry.getAttribute("data-color"))).toEqual(["foreground", "warning", "success", "destructive"]);
  expect(tabs.map((entry) => entry.style.getPropertyValue("--a"))).toEqual(["1.000", "0.000", "0.000", "0.000"]);
  expect(screen.getByRole("tablist", { name: "Tarefas por status" }).parentElement?.style.getPropertyValue("--pos")).toBe("0.0000");
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  expect(screen.queryByRole("link", { name: /Enviar relatório/ })).not.toBeInTheDocument();

  // As conversas do `agents.db` estão na API, mas a lista é só de pessoa: nenhuma vira linha.
  const luz = within(screen.getByRole("tabpanel")).getByRole("link", { name: /Pagar conta de luz/ });
  expect(luz).toHaveAttribute("href", "/user-1/tarefas/luz");
  expect(luz).toHaveTextContent("atrasada 1 dia");
  expect(within(luz).getByText("#casa")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Qual hotel prefere/ })).not.toBeInTheDocument();

  expect(titlesOf("Em aberto")).toEqual(["Pagar conta de luz", "Projeto longo"]);
  expect(titlesOf("Reservadas")).toEqual(["Trocar o pneu"]);
  expect(titlesOf("Feitas")).toEqual(["Enviar relatório"]);
  expect(titlesOf("Canceladas")).toEqual(["Renovar assinatura"]);
  // A Sem status só aparece na agenda.
  for (const name of TAB_NAMES) {
    openTab(name);
    expect(screen.queryByRole("link", { name: /Almoço no escritório/ })).not.toBeInTheDocument();
  }
});

test("cada aba é uma lista simples, na ordem dela", async () => {
  serve([
    taskFixture({ id: "tarde", name: "Tarde", status: "todo", startedAt: "2026-09-15T15:00:00-03:00" }),
    taskFixture({ id: "sem-data", name: "Sem data nenhuma", status: "todo" }),
    taskFixture({ id: "cedo", name: "Cedo", status: "todo", startedAt: "2026-09-14T08:00:00-03:00" }),
    taskFixture({ id: "velha", name: "Reservada velha", status: "reserved", updatedAt: "2026-09-01T10:00:00.000Z" }),
    taskFixture({ id: "nova", name: "Reservada nova", status: "reserved", updatedAt: "2026-09-10T10:00:00.000Z" }),
    taskFixture({ id: "f1", name: "Feita antes", status: "done", updatedAt: "2026-09-02T10:00:00.000Z" }),
    taskFixture({ id: "f2", name: "Feita depois", status: "done", updatedAt: "2026-09-12T10:00:00.000Z" }),
  ]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Cedo/ });

  // Em aberto por data, as sem data no fim.
  expect(titlesOf("Em aberto")).toEqual(["Cedo", "Tarde", "Sem data nenhuma"]);
  expect(titlesOf("Reservadas")).toEqual(["Reservada nova", "Reservada velha"]);
  expect(titlesOf("Feitas")).toEqual(["Feita depois", "Feita antes"]);
});

test("a aba vazia continua na faixa, com zero, e diz que não há tarefa; as setas trocam de aba", async () => {
  serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  expect(TAB_NAMES.map(countOf)).toEqual([1, 0, 0, 0]);
  fireEvent.keyDown(tab("Em aberto"), { key: "ArrowRight" });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Nenhuma tarefa aqui.");
  expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).not.toBeInTheDocument();
  fireEvent.keyDown(tab("Reservadas"), { key: "End" });
  expect(tab("Canceladas")).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(tab("Canceladas"), { key: "Home" });
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
});

test("o cartão não tem botão de status à esquerda, só o glifo ao lado da prioridade", async () => {
  serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", priority: "high" })]);
  render(<TaskListScreen userId="user-1" />);

  const row = (await screen.findByRole("link", { name: /Pagar conta de luz/ })).closest("li") as HTMLElement;
  expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  expect(within(row).getByRole("img", { name: "Em aberto" })).toBeInTheDocument();
});

test("nenhuma tarefa de agente aparece na lista", async () => {
  serve(tabTasks, drawerConversations);
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  for (const name of TAB_NAMES) {
    openTab(name);
    expect(screen.queryByRole("link", { name: /Pesquisar voos|Resumo guardado|Qual hotel/ })).not.toBeInTheDocument();
  }
});

const hierarchy = [
  taskFixture({ id: "proposta", name: "Revisar proposta", status: "todo", subtaskIds: ["ler", "anotar"] }),
  taskFixture({ id: "ler", name: "Ler a proposta", status: "done", parentTaskId: "proposta", revision: 4 }),
  taskFixture({ id: "anotar", name: "Anotar as dúvidas", status: "todo", parentTaskId: "proposta", revision: 2, startedAt: "2026-09-20T12:00:00.000Z" }),
  taskFixture({ id: "rascunho", name: "Escrever o rascunho", status: "todo", parentTaskId: "fora-da-lista" }),
];

test("a subtarefa só aparece dentro da principal: a principal mostra quantas estão feitas e as abas contam só as principais", async () => {
  serve(hierarchy);
  render(<TaskListScreen userId="user-1" />);

  await screen.findByRole("link", { name: /Revisar proposta/ });
  // Nenhuma subtarefa é linha da aba: as duas só existem dentro da gaveta da principal.
  const drawer = screen.getByRole("list", { name: "Subtarefas de “Revisar proposta”" });
  expect(screen.getAllByRole("link", { name: /Ler a proposta|Anotar as dúvidas/ }).every((link) => drawer.contains(link))).toBe(true);
  expect(countOf("Em aberto")).toBe(2);
  expect(countOf("Feitas")).toBe(0);

  const toggle = screen.getByRole("button", { name: "Subtarefas de “Revisar proposta”: 1 de 2 feitas" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(toggle).toHaveTextContent("1 de 2 feitas");
  // Fica no topo do fio, antes da primeira subtarefa.
  expect(toggle.compareDocumentPosition(drawer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // A principal fora da lista não segura a subtarefa: ela continua linha.
  expect(within(screen.getByRole("tabpanel")).getByRole("link", { name: /Escrever o rascunho/ })).toBeInTheDocument();
});

test("a gaveta vem aberta com as subtarefas, cada uma levando ao seu detalhe, e a linha das feitas fecha e reabre", async () => {
  serve(hierarchy);
  render(<TaskListScreen userId="user-1" />);

  const toggle = await screen.findByRole("button", { name: /Subtarefas de “Revisar proposta”/ });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  // Na ordem em que a lista vem da API: a feita depois da aberta.
  const drawer = screen.getByRole("list", { name: "Subtarefas de “Revisar proposta”" });
  expect(within(drawer).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Anotar as dúvidas", "/user-1/tarefas/anotar"],
    ["Ler a proposta", "/user-1/tarefas/ler"],
  ]);

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("list", { name: "Subtarefas de “Revisar proposta”" })).not.toBeInTheDocument();

  fireEvent.click(toggle);
  expect(screen.getByRole("list", { name: "Subtarefas de “Revisar proposta”" })).toBeInTheDocument();
});

const glyphOf = (name: string) => new RegExp(`Mudar status de “${name}”`);

test("o glifo da subtarefa abre a escolha dos cinco status e grava com a revisão dela", async () => {
  const api = serve(hierarchy);
  render(<TaskListScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: glyphOf("Anotar as dúvidas") }));
  const list = within(screen.getByRole("dialog", { name: "Status de “Anotar as dúvidas”" })).getByRole("listbox", { name: "Status da tarefa" });
  expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Em aberto", "Reservada", "Feito", "Cancelada", "Sem status",
  ]);
  expect(within(list).getByRole("option", { name: "Em aberto" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(within(list).getByRole("option", { name: "Feito" }));

  await waitFor(() => expect(api.calls.some((call) => call.method === "PATCH")).toBe(true));
  expect(api.calls.find((call) => call.method === "PATCH")).toMatchObject({
    pathname: "/api/tasks/anotar",
    body: { expectedRevision: 2, status: "done" },
  });
  await waitFor(() => expect(screen.getByRole("button", { name: /Subtarefas de “Revisar proposta”/ })).toHaveTextContent("2 de 2 feitas"));
});

test("a subtarefa sem data de início não oferece Sem status: o domínio recusaria a tarefa de referência sem início", async () => {
  serve(hierarchy);
  render(<TaskListScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: glyphOf("Ler a proposta") }));
  const list = within(screen.getByRole("dialog", { name: "Status de “Ler a proposta”" })).getByRole("listbox", { name: "Status da tarefa" });

  expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Em aberto", "Reservada", "Feito", "Cancelada"]);
});

test("escolher Sem status na subtarefa manda o status nulo", async () => {
  const api = serve(hierarchy);
  render(<TaskListScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: glyphOf("Anotar as dúvidas") }));
  fireEvent.click(screen.getByRole("option", { name: "Sem status" }));

  await waitFor(() => expect(api.calls.some((call) => call.method === "PATCH")).toBe(true));
  expect(api.calls.find((call) => call.method === "PATCH")?.body).toEqual({ expectedRevision: 2, status: null });
});

test("a lista pede só as tarefas acompanhadas: nem as Sem status, nem a agenda", async () => {
  const api = serve(tasks);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  expect(api.calls.map((call) => call.pathname)).toContain("/api/tasks/tracked");
  expect(api.calls.map((call) => call.pathname)).not.toContain("/api/tasks/reference");
  expect(api.calls.map((call) => call.pathname)).not.toContain("/api/tasks");
});

test("avisa quando a lista falha e recarrega ao tentar de novo", async () => {
  const api = serve(tasks);
  api.failNext("GET", "/api/tasks/tracked", 503);
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as tarefas.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
});

test("convida a criar a primeira tarefa quando não há nenhuma tarefa, e leva ao formulário de tarefa", async () => {
  serve([]);
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("heading", { name: "Nenhuma tarefa por aqui" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Nova tarefa" }));
  expect(push).toHaveBeenCalledWith("/user-1/tarefas/nova");
});

const serieRule = { frequency: "daily" as const, interval: 1, timeOfDay: "18:00", timeZone: "America/Sao_Paulo", startsOn: "2026-09-01" };

test("uma série aparece uma vez, pela ocorrência em aberto mais próxima, com a regra no lugar do horário", async () => {
  serve([
    taskFixture({ id: "dia-14", name: "Pagar fatura", status: "todo", startedAt: "2026-09-14T18:00:00-03:00", recurrence: { id: "serie-1", occurrenceOn: "2026-09-14", detached: false, rule: serieRule } }),
    taskFixture({ id: "dia-15", name: "Pagar fatura", status: "todo", startedAt: "2026-09-15T18:00:00-03:00", recurrence: { id: "serie-1", occurrenceOn: "2026-09-15", detached: false, rule: serieRule } }),
  ]);
  render(<TaskListScreen userId="user-1" />);

  const links = await screen.findAllByRole("link", { name: /Pagar fatura/ });
  expect(links).toHaveLength(1);
  expect(links[0]).toHaveAttribute("href", "/user-1/tarefas/dia-14");
  expect(within(links[0]).getByText("Todo dia, 18:00")).toBeInTheDocument();
});

const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }));
/** O elemento que desliza da linha: o último filho do corpo, depois das paradas. */
const sliderOf = (name: RegExp) => (screen.getByRole("link", { name }).closest("li") as HTMLElement).firstElementChild?.lastElementChild as HTMLElement;
function drag(target: Element, dx: number) {
  pointer(target, "pointerdown", 200);
  pointer(target, "pointermove", 200 + dx / 2);
  pointer(target, "pointermove", 200 + dx);
  pointer(target, "pointerup", 200 + dx);
}
const FAR = SWIPE_STOP_PX + 40;
const patches = (api: ReturnType<typeof serve>) => api.calls.filter((call) => call.method === "PATCH");

test("arrastar para a direita e soltar dá Feito: a gravação parte ao soltar, a linha fecha no lugar com as abas contando, e só então sai", async () => {
  const api = serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", revision: 3 }), taskFixture({ id: "pneu", name: "Trocar o pneu", status: "todo" })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  const slider = sliderOf(/Pagar conta de luz/);
  pointer(slider, "pointerdown", 200);
  pointer(slider, "pointermove", 240);
  expect(screen.getByRole("img", { name: "Feito" })).toHaveAttribute("data-armed", "false");
  pointer(slider, "pointermove", 200 + FAR);
  expect(screen.getByRole("img", { name: "Feito" })).toHaveAttribute("data-armed", "true");
  expect(screen.getByRole("img", { name: "Cancelar" })).toHaveAttribute("data-armed", "false");
  pointer(slider, "pointerup", 200 + FAR);

  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 3000 });
  expect(patches(api)[0]).toMatchObject({ pathname: "/api/tasks/luz", body: { expectedRevision: 3, status: "done" } });
  // O relógio falso avança sozinho: confere o instante pelo começo (13:00 UTC = 10:00 em São Paulo).
  expect((patches(api)[0].body as { finishedAt: string }).finishedAt).toMatch(/^2026-09-14T13:00:00/);
  // A aba de destino toma a cor da ação enquanto a linha, ainda na aba, fecha com o glifo novo.
  await waitFor(() => expect(tab("Feitas")).toHaveAttribute("data-landing", "success"));
  expect([countOf("Em aberto"), countOf("Feitas")]).toEqual([1, 1]);
  expect(within(screen.getByRole("link", { name: /Pagar conta de luz/ })).getByRole("img", { name: "Feito" })).toBeInTheDocument();

  await waitFor(() => expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).not.toBeInTheDocument());
  expect(tab("Feitas")).not.toHaveAttribute("data-landing");
  expect(screen.getByRole("link", { name: /Trocar o pneu/ })).toBeInTheDocument();
  expect(within(openTab("Feitas")).getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
});

test("arrastar para a esquerda reserva: grava Reservada, a tarefa perde a data e vai para Reservadas", async () => {
  const api = serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", revision: 3, startedAt: "2026-09-15T09:00:00-03:00" })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  drag(sliderOf(/Pagar conta de luz/), -FAR);

  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 3000 });
  expect(patches(api)[0].body).toEqual({ expectedRevision: 3, status: "reserved" });
  await waitFor(() => expect(countOf("Reservadas")).toBe(1));
  await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveTextContent("Nenhuma tarefa aqui."));
  // Reservada nunca tem data: a linha não escreve o quando.
  expect(within(openTab("Reservadas")).getByRole("link", { name: /Pagar conta de luz/ })).not.toHaveTextContent("15/09");
});

test("arrastar para a direita até a segunda parada cancela: Cancelar arma no lugar de Feito e grava Cancelada", async () => {
  const api = serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", revision: 3 })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  const slider = sliderOf(/Pagar conta de luz/);
  const far = SWIPE_SECOND_STOP_PX + 6;
  pointer(slider, "pointerdown", 200);
  pointer(slider, "pointermove", 200 + FAR);
  pointer(slider, "pointermove", 200 + far);
  expect(screen.getByRole("img", { name: "Cancelar" })).toHaveAttribute("data-armed", "true");
  expect(screen.getByRole("img", { name: "Feito" })).toHaveAttribute("data-armed", "false");
  expect(screen.queryByRole("button", { name: "Cancelar" })).not.toBeInTheDocument();
  pointer(slider, "pointerup", 200 + far);

  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 3000 });
  expect(patches(api)[0].body).toEqual({ expectedRevision: 3, status: "cancel" });
  await waitFor(() => expect(tab("Canceladas")).toHaveAttribute("data-landing", "destructive"));
  expect(countOf("Canceladas")).toBe(1);
  await waitFor(() => expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).not.toBeInTheDocument());
});

test("Reservadas: para a esquerda volta a Em aberto, sem data; para a direita, Feito", async () => {
  const api = serve([
    taskFixture({ id: "pneu", name: "Trocar o pneu", status: "reserved", revision: 2 }),
    taskFixture({ id: "fotos", name: "Organizar fotos", status: "reserved", revision: 5 }),
  ]);
  render(<TaskListScreen userId="user-1" />);
  await loaded();
  openTab("Reservadas");

  drag(sliderOf(/Trocar o pneu/), -FAR);
  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 3000 });
  expect(patches(api)[0].body).toEqual({ expectedRevision: 2, status: "todo" });

  drag(sliderOf(/Organizar fotos/), FAR);
  await waitFor(() => expect(patches(api)).toHaveLength(2), { timeout: 3000 });
  expect(patches(api)[1].body).toMatchObject({ expectedRevision: 5, status: "done" });
  await waitFor(() => expect([countOf("Em aberto"), countOf("Reservadas"), countOf("Feitas")]).toEqual([1, 0, 1]));
});

test("Feitas e Canceladas: para a direita devolve a Em aberto (a Feita limpa a conclusão); para a esquerda a linha não anda", async () => {
  const api = serve([
    taskFixture({ id: "relatorio", name: "Enviar relatório", status: "done", revision: 4, finishedAt: "2026-09-13T15:00:00-03:00" }),
    taskFixture({ id: "assinatura", name: "Renovar assinatura", status: "cancel", revision: 2 }),
  ]);
  render(<TaskListScreen userId="user-1" />);
  await loaded();

  openTab("Feitas");
  drag(sliderOf(/Enviar relatório/), -FAR);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(patches(api)).toHaveLength(0);

  drag(sliderOf(/Enviar relatório/), FAR);
  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 3000 });
  expect(patches(api)[0].body).toEqual({ expectedRevision: 4, status: "todo", finishedAt: null });
  await waitFor(() => expect(countOf("Em aberto")).toBe(1));

  openTab("Canceladas");
  drag(sliderOf(/Renovar assinatura/), FAR);
  await waitFor(() => expect(patches(api)).toHaveLength(2), { timeout: 3000 });
  expect(patches(api)[1].body).toEqual({ expectedRevision: 2, status: "todo" });
});

test("a sessão somente leitura não desliza", async () => {
  const api = serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" })]);
  setReadOnly(true);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  drag(sliderOf(/Pagar conta de luz/), FAR);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });

  expect(patches(api)).toHaveLength(0);
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  setReadOnly(false);
});

test("revisão desatualizada no gesto: a tela avisa, relê a lista e a linha volta", async () => {
  const api = serve([taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", revision: 1 })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  // Outra tela editou a tarefa depois da leitura: a revisão no servidor passa a 2.
  const table = api.store.table<TaskDto>("tasks");
  table.set("luz", { ...(table.get("luz") as TaskDto), revision: 2 });

  drag(sliderOf(/Pagar conta de luz/), FAR);

  expect(await screen.findByRole("alert", undefined, { timeout: 3000 })).toHaveTextContent("Esta tarefa mudou em outro lugar");
  expect(patches(api)).toHaveLength(1);
  expect(patches(api)[0].body).toMatchObject({ expectedRevision: 1 });
  expect(await screen.findByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(countOf("Em aberto")).toBe(1);
  expect(tab("Feitas")).not.toHaveAttribute("data-landing");
});

/** Os parâmetros da última consulta à lista de tarefas, como saíram na rede. */
function lastTrackedQuery(api: ReturnType<typeof serve>): Record<string, string> {
  const tracked = api.calls.filter((call) => call.pathname === "/api/tasks/tracked");
  return tracked[tracked.length - 1]?.query ?? {};
}

test("uma ficha estreita a lista na tela, sem ir à consulta, e as outras continuam como opções", async () => {
  const api = serve([
    taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", tags: ["casa"] }),
    taskFixture({ id: "treino", name: "Treino de força", status: "todo", tags: ["saude"] }),
  ]);
  renderWithMenu();
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  fireEvent.click(await menu().findByRole("button", { name: "#casa" }));

  await waitFor(() => expect(screen.queryByRole("link", { name: /Treino de força/ })).not.toBeInTheDocument());
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(lastTrackedQuery(api)).toEqual({});
  expect(menu().getByRole("button", { name: "#casa" })).toHaveAttribute("aria-pressed", "true");
  expect(menu().getByRole("button", { name: "#saude" })).toHaveAttribute("aria-pressed", "false");
  // Com ficha escolhida, o título diz quantas tarefas passaram, e de quantas.
  expect(menu().getByRole("heading", { name: /Tarefas/ })).toHaveTextContent("1 de 2");
});

test("dentro de uma faceta as fichas somam; entre facetas, restringem", async () => {
  serve([
    taskFixture({ id: "a", name: "Urgente da casa", status: "todo", priority: "urgent", tags: ["casa"] }),
    taskFixture({ id: "b", name: "Baixa do dia", status: "todo", priority: "low", tags: ["casa"] }),
    taskFixture({ id: "c", name: "Média do dia", status: "todo", priority: "medium", tags: ["saude"] }),
  ]);
  renderWithMenu();
  await screen.findByRole("link", { name: /Média do dia/ });

  fireEvent.click(await menu().findByRole("button", { name: "Baixa" }));
  fireEvent.click(menu().getByRole("button", { name: "Urgente" }));

  await waitFor(() => expect(screen.queryByRole("link", { name: /Média do dia/ })).not.toBeInTheDocument());
  expect(screen.getByRole("link", { name: /Urgente da casa/ })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Baixa do dia/ })).toBeInTheDocument();
  // Com Urgente e Baixa escolhidas, #saude não traria nada: a ficha fica apagada, e ainda pode ser tocada.
  expect(menu().getByRole("button", { name: "#saude" })).toHaveAttribute("data-empty");
  expect(menu().getByRole("button", { name: "#casa" })).not.toHaveAttribute("data-empty");

  fireEvent.click(menu().getByRole("button", { name: "#saude" }));

  expect(await screen.findByRole("heading", { name: "Nenhuma tarefa passou no filtro" })).toBeInTheDocument();
});

test("as fichas vêm do que está na lista: status, tipo, projeto, quando e outros", async () => {
  serve([
    taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo", startedAt: "2026-09-13T00:00:00-03:00" }),
    taskFixture({ id: "treino", name: "Treino de força", kind: "training", status: "todo", startedAt: "2026-09-14T07:00:00-03:00" }),
  ], [conversation({ id: "resumo", title: "Resumo da semana", situation: "to_review" })]);
  renderWithMenu();
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  const group = (name: string) => within(menu().getByRole("group", { name }));
  await menu().findByRole("group", { name: "Tipo" });
  // Só há tarefa de pessoa: não existe a fileira "Quem". O status saiu das fichas: as abas o substituem.
  expect(menu().queryByRole("group", { name: "Quem" })).not.toBeInTheDocument();
  expect(menu().queryByRole("group", { name: "Status" })).not.toBeInTheDocument();
  expect(group("Tipo").getAllByRole("button").map((button) => button.textContent)).toEqual(["Padrão", "Treino"]);
  expect(group("Quando").getByRole("button", { name: "Atrasadas" })).toBeInTheDocument();
  expect(group("Quando").getByRole("button", { name: "Hoje" })).toBeInTheDocument();

  fireEvent.click(group("Quando").getByRole("button", { name: "Atrasadas" }));

  await waitFor(() => expect(screen.queryByRole("link", { name: /Treino de força/ })).not.toBeInTheDocument());
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
});

test("a busca por texto espera a digitação parar, tira os espaços das pontas e manda q", async () => {
  const api = serve(tasks);
  renderWithMenu();
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  fireEvent.change(menu().getByRole("searchbox", { name: "Buscar nas tarefas" }), { target: { value: "  viagem " } });

  await waitFor(() => expect(lastTrackedQuery(api)).toMatchObject({ q: "viagem" }));
  // A busca vale para as quatro abas: as contagens dizem onde está o que ela achou.
  await waitFor(() => expect(TAB_NAMES.map(countOf)).toEqual([0, 1, 0, 0]));
  expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).not.toBeInTheDocument();
  expect(within(openTab("Reservadas")).getByRole("link", { name: /Organizar fotos da viagem/ })).toBeInTheDocument();
});

test("Limpar tira as fichas e a busca, e volta à lista inteira", async () => {
  const api = serve(tasks);
  renderWithMenu();
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  expect(menu().queryByRole("button", { name: "Limpar filtros" })).not.toBeInTheDocument();

  fireEvent.change(menu().getByRole("searchbox", { name: "Buscar nas tarefas" }), { target: { value: "viagem" } });
  await waitFor(() => expect(lastTrackedQuery(api)).toMatchObject({ q: "viagem" }));
  fireEvent.click(await menu().findByRole("button", { name: "Sem dia" }));

  fireEvent.click(menu().getByRole("button", { name: "Limpar filtros" }));

  await waitFor(() => expect(lastTrackedQuery(api)).toEqual({}));
  expect(menu().getByRole("searchbox", { name: "Buscar nas tarefas" })).toHaveValue("");
  expect(await screen.findByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(menu().queryByRole("button", { name: "Limpar filtros" })).not.toBeInTheDocument();
});

test("com filtro ativo e nada encontrado, diz que nenhuma tarefa passou no filtro", async () => {
  serve(tasks);
  renderWithMenu();
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  fireEvent.change(menu().getByRole("searchbox", { name: "Buscar nas tarefas" }), { target: { value: "inexistente" } });

  expect(await screen.findByRole("heading", { name: "Nenhuma tarefa passou no filtro" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Nenhuma tarefa por aqui" })).not.toBeInTheDocument();

  fireEvent.click(within(screen.getByRole("region", { name: "Lista de tarefas" })).getByRole("button", { name: "Limpar filtros" }));
  expect(await screen.findByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
});

/** Quantas leituras da lista de tarefas saíram para a rede até agora. */
function trackedReads(api: ReturnType<typeof serve>) {
  return () => api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length;
}

test("sem tarefa de agente em aberto na lista, ela não se relê em intervalo", async () => {
  const api = serve(tasks, [conversation({ id: "pesquisa", title: "Pesquisar voos", status: "running" })]);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  const reads = trackedReads(api);
  const before = reads();

  await act(async () => { await vi.advanceTimersByTimeAsync(9000); });

  expect(reads()).toBe(before);
  expect(screen.queryByRole("link", { name: /Pesquisar voos/ })).not.toBeInTheDocument();
});

test("cada linha mostra a marca e o nome do projeto, o personal inclusive", async () => {
  serve([
    taskFixture({ id: "braid", name: "Revisar o PR", status: "todo", project: projectFixture("p-tp", "timeline_project") }),
    taskFixture({ id: "casa", name: "Pagar a luz", status: "todo" }),
  ]);
  const { container } = render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Revisar o PR/ });

  const lineOf = (title: RegExp) => (screen.getByRole("link", { name: title }).closest("li") as HTMLElement).querySelector("[data-project-mark]");
  expect(lineOf(/Revisar o PR/)?.parentElement).toHaveTextContent("timeline_project");
  expect(lineOf(/Revisar o PR/)).toHaveAttribute("data-project-glyph", "sun");
  expect(lineOf(/Pagar a luz/)?.parentElement).toHaveTextContent("diario");
  expect(container.querySelectorAll("[data-project-mark]")).toHaveLength(2);
});

test("sem tarefa de pessoa, a conversa em andamento não aparece: a tela convida a criar a primeira tarefa", async () => {
  serve([], [conversation({ id: "pesquisa", title: "Pesquisar voos", status: "running" })]);
  render(<TaskListScreen userId="user-1" />);

  expect(await screen.findByRole("heading", { name: "Nenhuma tarefa por aqui" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Nova tarefa" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Pesquisar voos/ })).not.toBeInTheDocument();
});

test("puxar a tela relê a lista com os filtros atuais, sem voltar ao esqueleto", async () => {
  const api = serve(tasks);
  render(<><PullToRefresh /><TaskListScreen userId="user-1" /></>);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });
  const reads = () => api.calls.filter((call) => call.pathname === "/api/tasks/tracked").length;
  const before = reads();

  const table = api.store.table<TaskDto>("tasks");
  table.set("luz", { ...(table.get("luz") as TaskDto), name: "Pagar conta de água" });
  pullDown();

  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(await screen.findByRole("link", { name: /Pagar conta de água/ })).toBeInTheDocument();
  expect(reads()).toBe(before + 1);
  expect(screen.queryByText("Carregando tarefas…")).not.toBeInTheDocument();
});

test("o puxão que falha mantém a lista na tela e avisa; o seguinte que dá certo tira o aviso", async () => {
  const api = serve(tasks);
  render(<><PullToRefresh /><TaskListScreen userId="user-1" /></>);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  api.failNext("GET", "/api/tasks/tracked", 503);
  pullDown();

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível atualizar as tarefas. Tente novamente.");
  expect(screen.getByRole("link", { name: /Pagar conta de luz/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();

  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  pullDown();
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
});

const withReducedMotion = <T,>(run: () => T): T => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  try {
    return run();
  } finally {
    window.matchMedia = original;
  }
};

test("arrastar na faixa de status troca de aba pelo trilho; a lista de baixo acompanha", async () => {
  serve(tabTasks);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  withReducedMotion(() => {
    const target = tab("Em aberto");
    // Mais de meio painel (a janela do jsdom tem 1024): assenta no vizinho sem depender da velocidade do relogio.
    pointer(target, "pointerdown", 700);
    pointer(target, "pointermove", 600);
    pointer(target, "pointermove", 100);
    pointer(target, "pointerup", 100);
  });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(within(screen.getByRole("tabpanel")).getByRole("link", { name: /Trocar o pneu/ })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Pagar conta de luz/ })).not.toBeInTheDocument();
});

test("arrastar a partir do meio da lista desliza a linha e nao troca de aba", async () => {
  const api = serve(tabTasks);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  const slider = sliderOf(/Pagar conta de luz/);
  pointer(slider, "pointerdown", 400);
  pointer(slider, "pointermove", 380);
  pointer(slider, "pointermove", 340);
  expect((slider.closest("li") as HTMLElement)).toHaveAttribute("data-phase", "drag");
  expect(screen.getByRole("img", { name: "Reservar" })).toBeInTheDocument();
  pointer(slider, "pointerup", 340);
  expect(tab("Em aberto")).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("link", { name: /Trocar o pneu/ })).not.toBeInTheDocument();
  expect(patches(api)).toHaveLength(0);
});

test("um arrasto que comeca a ate 24 px da borda troca de aba e a linha embaixo nem comeca a deslizar", async () => {
  serve(tabTasks);
  render(<TaskListScreen userId="user-1" />);
  await screen.findByRole("link", { name: /Pagar conta de luz/ });

  const slider = sliderOf(/Pagar conta de luz/);
  withReducedMotion(() => {
    pointer(slider, "pointerdown", 6);
    pointer(slider, "pointermove", 6);
    pointer(slider, "pointermove", -600);
    expect(slider.closest("li")).toHaveAttribute("data-phase", "idle");
    pointer(slider, "pointerup", -600);
  });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Trocar o pneu");
});
