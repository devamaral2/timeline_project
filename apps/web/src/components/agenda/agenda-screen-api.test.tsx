import type { TaskDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SWIPE_SECOND_STOP_PX, SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { PullToRefresh } from "@/components/shell/pull-to-refresh";
import { createFakeApi } from "@/test/fake-api";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { pullDown } from "@/test/pull-down";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
const session = vi.hoisted(() => ({ state: { user: { userId: "user-1" }, ready: true } }));

vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));
vi.mock("@/lib/session/use-session", () => ({
  useSessionState: () => session.state,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const { AgendaScreen } = await import("./agenda-screen");
const { agendaRefreshEvent } = await import("./agenda-refresh");
const { SectionMenu } = await import("@/components/shell/section-menu");

const TODAY = "2026-09-14";

const tasks = [
  taskFixture({ id: "ev-1", name: "Revisar proposta", kind: "common", status: "todo", priority: "medium", tags: ["trabalho"], startedAt: "2026-09-14T09:00:00-03:00", estimatedFinishAt: "2026-09-14T10:30:00-03:00" }),
  taskFixture({ id: "ev-2", name: "Almoço no escritório", kind: "meal", status: undefined, startedAt: "2026-09-14T12:30:00-03:00", estimatedFinishAt: "2026-09-14T13:30:00-03:00" }),
  taskFixture({ id: "ev-4", name: "Café da manhã", kind: "meal", status: "done", startedAt: "2026-09-14T07:30:00-03:00", estimatedFinishAt: "2026-09-14T08:00:00-03:00" }),
  taskFixture({ id: "ev-5", name: "Plantão", kind: "common", status: "todo", startedAt: "2026-09-13T22:00:00-03:00", estimatedFinishAt: "2026-09-14T06:00:00-03:00" }),
  taskFixture({ id: "ev-6", name: "Entrega longa", kind: "common", status: "todo", longRunning: true, startedAt: "2026-09-14T08:00:00-03:00", estimatedFinishAt: "2026-09-30T18:00:00-03:00" }),
];

function dayOf(dayKey: string): HTMLElement {
  const section = document.querySelector<HTMLElement>(`[data-agenda-day="${dayKey}"]`);
  if (!section) throw new Error(`Dia ${dayKey} não está na tela`);
  return section;
}

/** Os caminhos das linhas de tarefa do dia, na ordem em que aparecem (cada linha de tarefa é um link). */
function taskHrefsOn(dayKey: string): string[] {
  return within(dayOf(dayKey)).getAllByRole("link").map((link) => link.getAttribute("href") ?? "");
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-09-14T10:00:00-03:00"));
  net.authedFetch.mockReset();
});

afterEach(() => {
  window.localStorage.clear();
  vi.useRealTimers();
});

function installApi(seed = tasks, pageSize?: number) {
  const api = createFakeApi({ areas: [tasksArea], seed: { tasks: seed }, pageSize });
  net.authedFetch.mockImplementation(api.authedFetch);
  return api;
}

test("the agenda reads the window through the API client and follows every page", async () => {
  const api = installApi(tasks, 2);
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);

  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  expect(api.calls.filter((call) => call.pathname === "/api/tasks")).toHaveLength(2);
  expect(taskHrefsOn(TODAY)).toEqual([
    "/user-1/tarefas/ev-5",
    "/user-1/tarefas/ev-4",
    "/user-1/tarefas/ev-1",
    "/user-1/tarefas/ev-2",
  ]);
});

test("cada tarefa vira a linha do livro-razão: horário, tipo, status, prioridade e projeto", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const today = within(dayOf(TODAY));

  // O glifo de status é só um desenho (não é botão): Sem status no almoço, Feito no café.
  expect(today.getAllByRole("img", { name: "Sem status" })).toHaveLength(1);
  expect(today.getAllByRole("img", { name: "Feito" })).toHaveLength(1);
  expect(today.queryByRole("button", { name: /Mudar status/ })).not.toBeInTheDocument();
  expect(today.getByText("09:00")).toBeInTheDocument();
  expect(today.getByText("10:30")).toBeInTheDocument();
  expect(today.getByText("1h30")).toBeInTheDocument();
  expect(today.getAllByText("Padrão").length).toBeGreaterThan(0);
  expect(dayOf(TODAY).querySelectorAll("[data-project-mark]").length).toBe(4);
});

test("an task that crosses midnight shows on the day it started and on the day it ends", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  expect(within(dayOf("2026-09-13")).getByRole("link", { name: /Plantão/ })).toBeInTheDocument();
  expect(within(dayOf(TODAY)).getByRole("link", { name: /Plantão/ })).toBeInTheDocument();
});

test("long-running tasks and steps do not show in the agenda", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  expect(screen.queryByRole("link", { name: /Entrega longa/ })).not.toBeInTheDocument();
});

test("the free windows between tasks stay, computed on the new data", async () => {
  window.localStorage.setItem("braid-agenda-free-time", "on");
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  expect(within(dayOf(TODAY)).getByRole("button", { name: "Planejar com o agente a janela livre das 10:30 às 12:30" })).toBeInTheDocument();
  expect(within(dayOf(TODAY)).getByRole("button", { name: "Planejar com o agente a janela livre das 13:30 às 24:00" })).toBeInTheDocument();
});

test("as fichas do menu saem das tarefas lidas e estreitam a agenda na tela, sem nova consulta", async () => {
  window.localStorage.setItem("braid-agenda-free-time", "on");
  const api = installApi();
  render(<><AgendaScreen userId="user-1" todayKey={TODAY} /><SectionMenu id="menu-agenda" section="agenda" title="Agenda" open onClose={() => {}} /></>);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const menu = within(screen.getByRole("region", { name: "Opções de agenda" }));
  const group = (name: string) => within(menu.getByRole("group", { name }));
  const reads = api.calls.length;

  // A tela publica as fichas num efeito, que pode rodar depois de as linhas já estarem no DOM.
  await menu.findByRole("group", { name: "Tipo" });
  // As mesmas fileiras da lista de tarefas, "Quando" inclusive.
  expect(group("Quando").getByRole("button", { name: "Hoje" })).toBeInTheDocument();
  expect(group("Tipo").getAllByRole("button").map((button) => button.textContent)).toEqual(["Padrão", "Refeição"]);
  // O status saiu das fichas: as abas da lista de tarefas o substituem.
  expect(menu.queryByRole("group", { name: "Status" })).not.toBeInTheDocument();

  fireEvent.click(group("Tipo").getByRole("button", { name: "Refeição" }));

  await waitFor(() => expect(taskHrefsOn(TODAY)).toEqual(["/user-1/tarefas/ev-4", "/user-1/tarefas/ev-2"]));
  expect(api.calls).toHaveLength(reads);
  // Com ficha escolhida, o tempo livre some, como na busca.
  expect(within(dayOf(TODAY)).queryByRole("button", { name: /Planejar com o agente/ })).not.toBeInTheDocument();

  fireEvent.click(menu.getByRole("button", { name: "Limpar filtros" }));
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
});

test("a day without tasks shows the empty state", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  expect(within(dayOf("2026-09-15")).getByText("Um dia livre, do seu jeito.")).toBeInTheDocument();
});

test("the header shows today's date while the week strip stays", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  expect(screen.getByRole("heading", { level: 1, name: "Segunda-feira, 14 de setembro" })).toBeInTheDocument();
  expect(document.querySelector('button[aria-current="date"]')).not.toBeNull();
});

test("the loading note shows while the window loads and goes away after it", async () => {
  installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);

  expect(screen.getByText("Carregando sua agenda…")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText("Carregando sua agenda…")).not.toBeInTheDocument());
});

test("a failed load shows the error alert", async () => {
  const api = installApi();
  api.failNext("GET", "/api/tasks", 500);
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar a agenda. Tente novamente.");
});

const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }));
/** O elemento que desliza da linha: o pai do `article`. */
const sliderOf = (name: string) => within(dayOf(TODAY)).getByRole("link", { name }).closest("article")?.parentElement as HTMLElement;
function drag(target: Element, dx: number) {
  pointer(target, "pointerdown", 200);
  pointer(target, "pointermove", 200 + dx / 2);
  pointer(target, "pointermove", 200 + dx);
  pointer(target, "pointerup", 200 + dx);
}
const FAR = SWIPE_STOP_PX + 40;
const patches = (api: ReturnType<typeof installApi>) => api.calls.filter((call) => call.method === "PATCH");

test("arrastar para a direita e soltar dá Feito: manda a revisão lida e o glifo da linha muda, com a linha no dia", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  drag(sliderOf("Revisar proposta"), FAR);

  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toMatchObject({
    pathname: "/api/tasks/ev-1",
    body: { expectedRevision: 1, status: "done", finishedAt: expect.stringMatching(/^2026-09-14T13:00:00\.\d{3}Z$/) },
  });
  await waitFor(() => expect(within(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" }).closest("article") as HTMLElement).getByRole("img", { name: "Feito" })).toBeInTheDocument());
  expect(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" })).toBeInTheDocument();
});

test("a Sem status também desliza: Feito grava com a revisão lida", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  drag(sliderOf("Almoço no escritório"), FAR);

  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toMatchObject({ pathname: "/api/tasks/ev-2", body: { expectedRevision: 1, status: "done" } });
});

test("arrastar para a esquerda reserva: a linha fecha no lugar, fecha a altura e some da agenda", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  drag(sliderOf("Revisar proposta"), -FAR);

  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 2000 });
  expect(patches(api)[0]).toMatchObject({ pathname: "/api/tasks/ev-1", body: { expectedRevision: 1, status: "reserved" } });
  expect(patches(api)[0].body).not.toHaveProperty("finishedAt");
  await waitFor(() => expect(within(dayOf(TODAY)).queryByRole("link", { name: "Revisar proposta" })).not.toBeInTheDocument());
});

test("arrastar para a direita até a segunda parada cancela: a tarefa sai da agenda", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  drag(sliderOf("Revisar proposta"), SWIPE_SECOND_STOP_PX + 6);

  await waitFor(() => expect(patches(api)).toHaveLength(1), { timeout: 2000 });
  expect(patches(api)[0]).toMatchObject({ pathname: "/api/tasks/ev-1", body: { expectedRevision: 1, status: "cancel" } });
  await waitFor(() => expect(within(dayOf(TODAY)).queryByRole("link", { name: "Revisar proposta" })).not.toBeInTheDocument());
});

test("uma revisão velha no gesto avisa e recarrega a agenda", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const agendaReads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/tasks").length;
  const readsBefore = agendaReads();

  api.failNext("PATCH", "/api/tasks/ev-2", 409);
  drag(sliderOf("Almoço no escritório"), FAR);

  expect(await screen.findByRole("alert")).toHaveTextContent("Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.");
  await waitFor(() => expect(agendaReads()).toBeGreaterThan(readsBefore));
  expect(within(dayOf(TODAY)).getByRole("link", { name: "Almoço no escritório" })).toBeInTheDocument();
});

test("um gesto recusado mostra a mensagem de nova tentativa e mantém a linha", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  api.failNext("PATCH", "/api/tasks/ev-2", 500);
  drag(sliderOf("Almoço no escritório"), FAR);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível trocar o status. Tente novamente.");
  expect(within(dayOf(TODAY)).getByRole("link", { name: "Almoço no escritório" })).toBeInTheDocument();
});

test("o gesto recusado com a releitura também falhando devolve a linha reservada ao dia, sem mexer nas outras", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const hrefsBefore = taskHrefsOn(TODAY);

  api.failNext("PATCH", "/api/tasks/ev-1", 500);
  api.failNext("GET", "/api/tasks", 500);
  drag(sliderOf("Revisar proposta"), -FAR);

  expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("Não foi possível trocar o status. Tente novamente.");
  expect(taskHrefsOn(TODAY)).toEqual(hrefsBefore);
});

test("o gesto Feito recusado com a releitura também falhando devolve o glifo de antes", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const statusOf = () => within(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" }).closest("article") as HTMLElement).queryByRole("img", { name: "Feito" });
  expect(statusOf()).toBeNull();

  api.failNext("PATCH", "/api/tasks/ev-1", 500);
  api.failNext("GET", "/api/tasks", 500);
  drag(sliderOf("Revisar proposta"), FAR);

  expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toHaveTextContent("Não foi possível trocar o status. Tente novamente.");
  expect(statusOf()).toBeNull();
});

test("dois gestos no mesmo cartão com a primeira gravação no ar: o segundo é recusado e a recusa do primeiro devolve o status de antes", async () => {
  const api = installApi();
  const gate = Promise.withResolvers<void>();
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      await gate.promise;
      api.failNext("PATCH", "/api/tasks/ev-1", 500);
    }
    return api.authedFetch(path, init);
  });
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const feito = () => within(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" }).closest("article") as HTMLElement).queryByRole("img", { name: "Feito" });
  const sent = () => net.authedFetch.mock.calls.filter(([, init]) => init?.method === "PATCH");

  // O primeiro gesto antecipa Feito e a gravação fica no ar; o segundo, no mesmo cartão, não grava nada.
  drag(sliderOf("Revisar proposta"), FAR);
  await waitFor(() => expect(feito()).not.toBeNull());
  await waitFor(() => expect(sent()).toHaveLength(1));
  drag(sliderOf("Revisar proposta"), FAR);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(sent()).toHaveLength(1);
  expect(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" })).toBeInTheDocument();

  // A recusa da gravação e a releitura que também falha: o cartão volta ao status que o servidor aceitou.
  api.failNext("GET", "/api/tasks", 500);
  await act(async () => { gate.resolve(); });
  expect(await screen.findByText("Não foi possível trocar o status. Tente novamente.", {}, { timeout: 3000 })).toBeInTheDocument();
  expect(feito()).toBeNull();
  expect(within(dayOf(TODAY)).getAllByRole("link", { name: "Revisar proposta" })).toHaveLength(1);
  expect(sent()).toHaveLength(1);
});

test("o gesto recusado depois de uma releitura que moveu a tarefa não devolve a linha velha nem duplica", async () => {
  const api = installApi();
  const gate = Promise.withResolvers<void>();
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      await gate.promise;
      api.failNext("PATCH", "/api/tasks/ev-1", 500);
    }
    return api.authedFetch(path, init);
  });
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const NEXT_DAY = "2026-09-15";

  // O gesto antecipa Feito e a gravação fica no ar.
  drag(sliderOf("Revisar proposta"), FAR);
  await waitFor(() => expect(net.authedFetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));

  // Outra gravação move a tarefa para terça e uma releitura troca os dois dias.
  const table = api.store.table<TaskDto>("tasks");
  table.set("ev-1", { ...(table.get("ev-1") as TaskDto), revision: 2, startedAt: "2026-09-15T09:00:00-03:00", estimatedFinishAt: "2026-09-15T10:30:00-03:00" });
  await act(async () => { window.dispatchEvent(new Event(agendaRefreshEvent)); });
  await waitFor(() => expect(within(dayOf(NEXT_DAY)).getByRole("link", { name: "Revisar proposta" })).toBeInTheDocument());
  expect(within(dayOf(TODAY)).queryByRole("link", { name: "Revisar proposta" })).not.toBeInTheDocument();

  // A gravação velha é recusada e a releitura seguinte também falha: só a recusa decide o que a tela mostra.
  api.failNext("GET", "/api/tasks", 500);
  await act(async () => { gate.resolve(); });

  // A releitura que falha mostra o próprio aviso; o do gesto é o que se espera aqui.
  expect(await screen.findByText("Não foi possível trocar o status. Tente novamente.", {}, { timeout: 3000 })).toBeInTheDocument();
  expect(within(dayOf(TODAY)).queryByRole("link", { name: "Revisar proposta" })).not.toBeInTheDocument();
  expect(within(dayOf(NEXT_DAY)).getAllByRole("link", { name: "Revisar proposta" })).toHaveLength(1);
});

test("o gesto recusado depois de a pessoa abrir outra semana devolve o cartão ao dia que a leitura não trocou", async () => {
  const api = installApi();
  const gate = Promise.withResolvers<void>();
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      await gate.promise;
      api.failNext("PATCH", "/api/tasks/ev-1", 500);
    }
    return api.authedFetch(path, init);
  });
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const feito = () => within(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" }).closest("article") as HTMLElement).queryByRole("img", { name: "Feito" });
  const agendaReads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/tasks").length;

  vi.spyOn(window, "scrollTo").mockImplementation(() => {});

  // O gesto antecipa Feito e a gravação fica no ar.
  drag(sliderOf("Revisar proposta"), FAR);
  await waitFor(() => expect(feito()).not.toBeNull());
  await waitFor(() => expect(net.authedFetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1));

  // A pessoa abre a semana seguinte: a leitura troca só os dias dela e a semana de hoje fica em cache, com o cartão antecipado.
  const readsBefore = agendaReads();
  fireEvent.click(screen.getByRole("button", { name: /^setembro/i }));
  fireEvent.click(screen.getByRole("button", { name: /^21 de setembro/i }));
  await waitFor(() => expect(agendaReads()).toBeGreaterThan(readsBefore));
  await waitFor(() => expect(document.querySelector('[data-agenda-day="2026-09-21"]')).not.toBeNull());
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });

  // A recusa chega com a tela em outra semana; voltar a hoje relê, mas essa leitura falha: só a recusa pode ter devolvido o cartão.
  await act(async () => { gate.resolve(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  api.failNext("GET", "/api/tasks", 500);
  fireEvent.click(screen.getByRole("button", { name: /^setembro/i }));
  fireEvent.click(screen.getByRole("button", { name: /^14 de setembro/i }));

  await waitFor(() => expect(within(dayOf(TODAY)).getByRole("link", { name: "Revisar proposta" })).toBeInTheDocument());
  expect(feito()).toBeNull();
  expect(within(dayOf(TODAY)).getAllByRole("link", { name: "Revisar proposta" })).toHaveLength(1);
});

test("uma releitura que falha mantém a agenda na tela, sem o aviso de erro", async () => {
  const api = installApi();
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  api.failNext("GET", "/api/tasks", 500);
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4);
});

test("as linhas da agenda mostram a marca e o nome do projeto", async () => {
  installApi([
    taskFixture({ id: "ev-1", name: "Revisar proposta", status: "todo", startedAt: "2026-09-14T09:00:00-03:00", estimatedFinishAt: "2026-09-14T10:00:00-03:00", project: projectFixture("p-tp", "timeline_project") }),
    taskFixture({ id: "ev-2", name: "Almoço", kind: "meal", status: undefined, startedAt: "2026-09-14T12:30:00-03:00", estimatedFinishAt: "2026-09-14T13:30:00-03:00" }),
  ]);
  render(<AgendaScreen userId="user-1" todayKey={TODAY} />);

  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(2));
  const marks = [...dayOf(TODAY).querySelectorAll("[data-project-mark]")].map((mark) => `${mark.getAttribute("data-project-glyph")} ${mark.parentElement?.textContent}`);
  expect(marks).toEqual(["sun timeline_project", "wave diario"]);
});

test("puxar a tela relê a semana sem o carregando", async () => {
  const api = installApi();
  render(<><PullToRefresh /><AgendaScreen userId="user-1" todayKey={TODAY} /></>);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  const reads = () => api.calls.filter((call) => call.pathname === "/api/tasks").length;
  const before = reads();

  const loadingSeen: boolean[] = [];
  const observer = new MutationObserver(() => loadingSeen.push(screen.queryByText("Carregando sua agenda…") !== null));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  const table = api.store.table<TaskDto>("tasks");
  table.set("ev-1", { ...(table.get("ev-1") as TaskDto), name: "Revisar contrato" });
  pullDown();
  expect(await within(dayOf(TODAY)).findByRole("link", { name: /Revisar contrato/ })).toBeInTheDocument();
  observer.disconnect();

  expect(reads()).toBe(before + 1);
  expect(loadingSeen.some(Boolean)).toBe(false);
  // O indicador só recolhe depois de a leitura terminar.
  await waitFor(() => expect(document.querySelector("[data-phase]")).toHaveAttribute("data-phase", "idle"));
});

test("o puxão que falha mantém a agenda na tela e avisa", async () => {
  const api = installApi();
  render(<><PullToRefresh /><AgendaScreen userId="user-1" todayKey={TODAY} /></>);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));

  api.failNext("GET", "/api/tasks", 500);
  pullDown();

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar a agenda. Tente novamente.");
  expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4);
});

test("em sequência não há o puxão: lá o topo da lista já traz os dias anteriores", async () => {
  installApi();
  // Trocar de modo volta a página ao topo, e o jsdom não rola.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  render(<><PullToRefresh /><AgendaScreen userId="user-1" todayKey={TODAY} /><SectionMenu id="menu-agenda" section="agenda" title="Agenda" open onClose={() => {}} /></>);
  await waitFor(() => expect(within(dayOf(TODAY)).getAllByRole("link")).toHaveLength(4));
  // O modo mora na engrenagem do menu da barra inferior.
  fireEvent.click(screen.getByRole("button", { name: "Configurar agenda" }));
  fireEvent.click(screen.getByRole("button", { name: "Em sequência" }));
  await waitFor(() => expect(screen.getByRole("region", { name: "Agenda em lista contínua" })).toBeInTheDocument());

  pullDown({ release: false });

  expect(document.querySelector("[data-phase]")).toHaveAttribute("data-phase", "idle");
});
