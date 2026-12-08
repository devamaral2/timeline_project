import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule, TaskDto } from "@repo/contracts";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ScheduledTaskDetailView } = await import("./ScheduledTaskDetailView");

/** De segunda a sexta, às 07:00 de São Paulo. */
const WEEKDAYS_AT_SEVEN: Schedule = {
  mode: "repeat", date: "2026-12-01", time: "07:00", frequency: "weekly", interval: 1,
  weekdays: 0b0111110, monthDay: 1, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

const parent: TaskDto = taskFixture({
  id: "agendada-1",
  actor: "agent",
  kind: "cron",
  status: "preparing",
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: WEEKDAYS_AT_SEVEN,
  subtaskIds: ["execucao-1"],
});

const run: TaskDto = taskFixture({
  id: "execucao-1",
  actor: "agent",
  kind: "cron_run",
  status: "completed",
  name: "Resumo da manhã",
  parentTaskId: parent.id,
  startedAt: "2026-12-04T10:00:00.000Z",
  finishedAt: "2026-12-04T10:00:40.000Z",
});

let api: FakeApi;

function show(task: TaskDto = parent, tasks: TaskDto[] = [task, run]) {
  api = createFakeApi({ areas: [tasksArea, scheduledTasksArea], seed: { tasks } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return render(<ScheduledTaskDetailView userId="user-1" task={task} onPull={async () => {}} />);
}

/** O texto de um fato do agendamento ("Quando", "Próxima execução", "Depois"). */
function fact(label: string): string {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? "";
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Segunda-feira, 7 de dezembro de 2026, 10:00 em São Paulo.
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("o detalhe da tarefa agendada", () => {
  it("mostra o status, a regra e as próximas três execuções, só para leitura", async () => {
    show();

    expect(await screen.findByText("Dias úteis · 07:00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Aguardando execução");
    expect(fact("Próxima execução")).toBe("Ter, 8 dez · 07:00");
    expect(fact("Depois")).toBe("Qua, 9 dez · 07:00Qui, 10 dez · 07:00");
    expect(screen.queryByRole("button", { name: "Alterar agendamento" })).not.toBeInTheDocument();
  });

  it("o agendamento e o histórico vêm de uma leitura só", async () => {
    show();

    const history = await screen.findByRole("list", { name: /^Execuções/ });

    expect(within(history).getByRole("link")).toHaveAttribute("href", "/user-1/tarefas/execucao-1");
    expect(history).toHaveTextContent("Concluída40 s");
    expect(api.calls.filter((call) => call.method === "GET").map((call) => call.pathname)).toEqual(["/api/requests/scheduled/agendada-1"]);
  });

  it("uma tarefa agendada sem agendamento avisa, sem inventar um", async () => {
    show(taskFixture({ id: "antiga", actor: "agent", kind: "cron", status: "preparing", name: "Antiga" }), []);

    expect(await screen.findByText("Esta tarefa não tem agendamento.")).toBeInTheDocument();
    expect(screen.queryByText("Quando", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("a leitura que falha avisa, sem dizer que não há execuções", async () => {
    api = createFakeApi({ areas: [tasksArea, scheduledTasksArea], seed: { tasks: [parent] } });
    api.failNext("GET", "/api/requests/scheduled/agendada-1", 500);
    net.authedFetch.mockImplementation(api.authedFetch);
    render(<ScheduledTaskDetailView userId="user-1" task={parent} onPull={async () => {}} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o agendamento e as execuções.");
    expect(screen.queryByText("Nenhuma execução ainda.")).not.toBeInTheDocument();
  });
});
