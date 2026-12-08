import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule, TaskDto } from "@repo/contracts";
import { AGENT_REQUEST_POLL_MS } from "@/lib/tasks/agent-request-model";
import { SCHEDULED_IDLE_POLL_MS } from "@/lib/tasks/scheduled-task";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { finishRun, scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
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
  net.authedFetch.mockClear();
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

  it("o histórico diz qual tentativa cada execução é", async () => {
    const retried: TaskDto = { ...run, id: "execucao-2", attempt: 2, startedAt: "2026-12-04T10:05:00.000Z", finishedAt: "2026-12-04T10:05:40.000Z" };
    const withRetry: TaskDto = { ...parent, subtaskIds: ["execucao-1", "execucao-2"] };
    show(withRetry, [withRetry, { ...run, status: "failed", attempt: 1 }, retried]);

    const history = await screen.findByRole("list", { name: /^Execuções/ });

    const [second, first] = within(history).getAllByRole("listitem");
    expect(second).toHaveTextContent("Tentativa 2 de 4");
    expect(first).toHaveTextContent("Tentativa 1 de 4");
  });

  it("a de uma vez que espera uma nova tentativa continua se relendo, sem horário marcado", async () => {
    const waiting: TaskDto = {
      ...parent, status: "queued", subtaskIds: [], updatedAt: "2026-12-07T12:00:00.000Z",
      schedule: { ...WEEKDAYS_AT_SEVEN, mode: "once", date: "2026-12-07", time: "09:00" },
    };
    show(waiting, [waiting]);
    await screen.findByText("Uma vez, 7 dez · 09:00");
    const reads = () => api.calls.filter((call) => call.method === "GET").length;

    await act(() => vi.advanceTimersByTimeAsync(SCHEDULED_IDLE_POLL_MS));

    expect(reads()).toBe(2);
  });

  it("Executar agora roda pela API, mostra a execução aberta e volta à espera quando ela termina", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    expect(screen.queryByText(/simulad/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));
    expect(screen.getByRole("button", { name: "Executando…" })).toBeDisabled();
    const history = screen.getByRole("list", { name: /^Execuções/ });
    expect(within(history).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/user-1/tarefas/execucao-nova-1",
      "/user-1/tarefas/execucao-1",
    ]);

    finishRun(api, "execucao-nova-1");
    await act(() => vi.advanceTimersByTimeAsync(AGENT_REQUEST_POLL_MS));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Aguardando próxima execução"));
    expect(screen.getByRole("button", { name: "Executar agora" })).toBeEnabled();
  });

  it("Executar agora com uma execução já aberta diz o motivo e mostra a que está rodando", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    // Outra aba disparou depois desta leitura.
    await api.authedFetch("/api/requests/scheduled/agendada-1/runs", { method: "POST", headers: { "Idempotency-Key": "outra-aba" } });

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Já há uma execução em andamento.");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));
  });

  it("a falha ao executar avisa, e a nova tentativa reusa a mesma chave", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    api.failNext("POST", "/api/requests/scheduled/agendada-1/runs", 500);

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível executar agora.");
    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));

    const keys = net.authedFetch.mock.calls
      .filter(([path, init]) => String(path).endsWith("/runs") && (init as RequestInit)?.method === "POST")
      .map(([, init]) => new Headers((init as RequestInit).headers).get("Idempotency-Key"));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("aguardando o horário, nota sem pressa que a execução começou; a de uma vez termina e para de se reler", async () => {
    const once: TaskDto = { ...parent, schedule: { ...WEEKDAYS_AT_SEVEN, mode: "once", date: "2026-12-07", time: "10:01" }, subtaskIds: [] };
    show(once, [once]);
    await screen.findByText("Uma vez, 7 dez · 10:01");
    const reads = () => api.calls.filter((call) => call.method === "GET").length;

    await act(() => vi.advanceTimersByTimeAsync(AGENT_REQUEST_POLL_MS * 3));
    expect(reads()).toBe(1);

    // O horário chegou e a API disparou sozinha.
    vi.setSystemTime(new Date("2026-12-07T10:01:30-03:00"));
    await api.authedFetch("/api/requests/scheduled/agendada-1/runs", { method: "POST", headers: { "Idempotency-Key": "no-horario" } });
    await act(() => vi.advanceTimersByTimeAsync(SCHEDULED_IDLE_POLL_MS));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));

    finishRun(api, "execucao-nova-1");
    await act(() => vi.advanceTimersByTimeAsync(AGENT_REQUEST_POLL_MS));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Concluído"));

    const after = reads();
    await act(() => vi.advanceTimersByTimeAsync(SCHEDULED_IDLE_POLL_MS * 2));
    expect(reads()).toBe(after);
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
