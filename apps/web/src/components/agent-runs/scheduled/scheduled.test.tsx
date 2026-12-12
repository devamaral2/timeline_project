import type { Schedule, TaskDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { projectsArea } from "@/test/fake-api/projects";
import { scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { projectFixture } from "@/test/project-fixture";

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ScheduledTasksScreen } = await import("./ScheduledTasksScreen");
const { ScheduledTaskCreateScreen, ScheduledTaskDetailScreen, ScheduledTaskEditScreen } = await import("./ScheduledTaskScreens");

const WEEKDAYS_AT_SEVEN: Schedule = {
  mode: "repeat", date: "2026-12-01", time: "07:00", frequency: "weekly", interval: 1,
  weekdays: 0b0111110, monthDay: 1, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

const parent: TaskDto = taskFixture({
  id: "agendada-1", actor: "agent", kind: "cron", status: "queued", name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.", schedule: WEEKDAYS_AT_SEVEN, subtaskIds: ["execucao-1"],
});
const execution: TaskDto = taskFixture({
  id: "execucao-1", actor: "agent", kind: "cron_run", status: "completed", name: "Resumo da manhã", parentTaskId: parent.id,
  startedAt: "2026-12-04T10:00:00.000Z", finishedAt: "2026-12-04T10:00:40.000Z",
});

let api: FakeApi;
function install(tasks: TaskDto[] = [parent, execution]) {
  api = createFakeApi({ areas: [tasksArea, scheduledTasksArea, projectsArea], seed: { tasks, projects: [projectFixture("p-casa", "Casa")] } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

beforeEach(() => {
  for (const fn of Object.values(router)) fn.mockReset();
  net.authedFetch.mockReset();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Sao_Paulo" } as Intl.ResolvedDateTimeFormatOptions);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
  install();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("a lista mostra o nome, o agendamento por extenso e leva ao detalhe na area das execucoes", async () => {
  render(<ScheduledTasksScreen userId="user-1" />);
  const list = await screen.findByRole("list", { name: "Lista de tarefas agendadas" });

  const link = within(list).getByRole("link", { name: "Resumo da manhã" });
  expect(link).toHaveAttribute("href", "/user-1/execucoes/agendadas/agendada-1");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("1 tarefa agendada");
  expect(within(list).getByText("Aguardando próxima execução")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Nova agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/nova");
  expect(screen.getByRole("link", { name: "Voltar às execuções" })).toHaveAttribute("href", "/user-1/execucoes");
});

test("sem tarefas agendadas a tela explica; com a lista fora do ar avisa, em vez de dizer que nao ha nada", async () => {
  install([]);
  const first = render(<ScheduledTasksScreen userId="user-1" />);
  expect(await screen.findByRole("heading", { name: "Nenhuma tarefa agendada" })).toBeInTheDocument();
  first.unmount();

  api.failNext("GET", "/api/requests/scheduled", 404);
  render(<ScheduledTasksScreen userId="user-1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar as tarefas agendadas.");
  expect(screen.queryByRole("heading", { name: "Nenhuma tarefa agendada" })).toBeNull();
});

test("o detalhe mostra o agendamento e as execucoes, cada uma levando ao detalhe da execucao de agente", async () => {
  render(<ScheduledTaskDetailScreen userId="user-1" scheduleId="agendada-1" />);

  expect(await screen.findByRole("heading", { name: "Resumo da manhã" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Voltar para Agendadas" })).toHaveAttribute("href", "/user-1/execucoes/agendadas");
  const runs = await screen.findByRole("list", { name: "Execuções" });
  expect(within(runs).getByRole("link")).toHaveAttribute("href", "/user-1/execucoes/execucao-1");
  expect(screen.getByRole("button", { name: "Executar agora" })).toBeEnabled();
});

test("Executar agora abre a execucao e Editar leva a edicao da area; excluir volta para a lista", async () => {
  render(<ScheduledTaskDetailScreen userId="user-1" scheduleId="agendada-1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Executar agora" }));
  await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests/scheduled/agendada-1/runs")).toBe(true));

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Editar" }));
  expect(router.push).toHaveBeenCalledWith("/user-1/execucoes/agendadas/agendada-1/editar");

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Excluir" }));
  fireEvent.click(within(screen.getByRole("alertdialog", { name: "Excluir tarefa agendada" })).getByRole("button", { name: "Excluir" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/execucoes/agendadas"));
  expect(api.calls.some((call) => call.method === "DELETE" && call.pathname === "/api/requests/scheduled/agendada-1")).toBe(true);
});

test("tarefa agendada que nao existe avisa; a leitura que falha tambem", async () => {
  const first = render(<ScheduledTaskDetailScreen userId="user-1" scheduleId="nao-existe" />);
  expect(await screen.findByText("Tarefa agendada não encontrada.")).toBeInTheDocument();
  first.unmount();

  api.failNext("GET", "/api/requests/scheduled/agendada-1", 500);
  render(<ScheduledTaskDetailScreen userId="user-1" scheduleId="agendada-1" />);
  expect(await screen.findByText("Não foi possível carregar a tarefa agendada. Tente novamente.")).toBeInTheDocument();
});

test("a criacao grava a tarefa e abre o detalhe dela na area das execucoes", async () => {
  render(<ScheduledTaskCreateScreen userId="user-1" />);
  fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Resumo da tarde" } });
  fireEvent.change(screen.getByLabelText("Instrução"), { target: { value: "Resuma o dia." } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/user-1\/execucoes\/agendadas\/agendada-/)));
  expect(api.calls.filter((call) => call.method === "POST").map((call) => (call.body as { name: string }).name)).toEqual(["Resumo da tarde"]);
});

test("a edicao abre com o que esta gravado e volta ao detalhe depois de salvar", async () => {
  render(<ScheduledTaskEditScreen userId="user-1" scheduleId="agendada-1" />);
  const name = await screen.findByLabelText("Título");
  expect(name).toHaveValue("Resumo da manhã");
  fireEvent.change(name, { target: { value: "Resumo da manhã 2" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/execucoes/agendadas/agendada-1"));
});
