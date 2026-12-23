import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule, ScheduledRunDto, ScheduledTaskDto } from "@repo/contracts";
import { pickTime } from "@/components/edit/edit-test-helpers";
import { AGENT_REQUEST_POLL_MS } from "@/lib/tasks/agent-request-model";
import { SCHEDULED_IDLE_POLL_MS } from "@/lib/tasks/scheduled-task";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { finishRun, scheduledFixture, scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ScheduledTaskDetailView } = await import("./ScheduledTaskDetailView");
const { scheduledRoutes } = await import("@/components/agent-runs/scheduled/scheduled-routes");

/** De segunda a sexta, às 07:00 de São Paulo. */
const WEEKDAYS_AT_SEVEN: Schedule = {
  mode: "repeat", date: "2026-12-01", time: "07:00", frequency: "weekly", interval: 1,
  weekdays: 0b0111110, monthDay: 1, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

const run: ScheduledRunDto = {
  id: "execucao-1",
  status: "completed",
  attempt: 1,
  startedAt: "2026-12-04T10:00:00.000Z",
  finishedAt: "2026-12-04T10:00:40.000Z",
};

const parent: ScheduledTaskDto = scheduledFixture({
  id: "agendada-1",
  status: "preparing",
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: WEEKDAYS_AT_SEVEN,
  runs: [run],
});

let api: FakeApi;

function show(task: ScheduledTaskDto = parent, seeded: ScheduledTaskDto[] = [task]) {
  api = createFakeApi({ areas: [scheduledTasksArea], seed: { scheduled: seeded } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return render(<ScheduledTaskDetailView userId="user-1" task={task} routes={scheduledRoutes("user-1", task.id)} onPull={async () => {}} />);
}

/** O texto de um fato do agendamento ("Quando", "Próxima execução", "Depois"). */
function fact(label: string): string {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? "";
}

const writes = () => api.calls.filter((call) => call.method === "PUT" || call.method === "DELETE");

/** Abre "Mais ações" e escolhe um item. */
function chooseAction(name: "Editar" | "Excluir") {
  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

beforeEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
  router.back.mockReset();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Sao_Paulo" } as Intl.ResolvedDateTimeFormatOptions);
  net.authedFetch.mockClear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Segunda-feira, 7 de dezembro de 2026, 10:00 em São Paulo.
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("o detalhe da tarefa agendada", () => {
  it("mostra o status, a regra e as próximas três execuções, com o editor fechado", async () => {
    show();

    expect(await screen.findByText("Dias úteis · 07:00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Aguardando execução");
    expect(fact("Próxima execução")).toBe("Ter, 8 dez · 07:00");
    expect(fact("Depois")).toBe("Qua, 9 dez · 07:00Qui, 10 dez · 07:00");
    expect(screen.getByRole("button", { name: "Alterar agendamento" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Tipo de agendamento" })).not.toBeInTheDocument();
  });

  it("Alterar agendamento edita no lugar e grava só o agendamento, sem desfazer o que mudou em outro lugar", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    // Outra aba trocou a instrução depois desta leitura.
    api.store.table<ScheduledTaskDto>("scheduled").set(parent.id, { ...parent, description: "Resuma só o que é urgente." });

    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));
    pickTime("Hora", "18:30");

    expect(fact("Quando")).toBe("Dias úteis · 18:30");
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Salvar agendamento" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Salvar agendamento" })).not.toBeInTheDocument());
    expect(writes()).toEqual([expect.objectContaining({
      method: "PUT",
      pathname: "/api/requests/scheduled/agendada-1",
      body: { schedule: { ...WEEKDAYS_AT_SEVEN, time: "18:30" } },
    })]);
    expect(fact("Próxima execução")).toBe("Seg, 7 dez · 18:30");
    expect(api.store.table<ScheduledTaskDto>("scheduled").get(parent.id)?.description).toBe("Resuma só o que é urgente.");
    expect(screen.getByText("Resuma só o que é urgente.")).toBeInTheDocument();
  });

  it("Cancelar o editor, ou salvar sem mudar nada, não grava", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");

    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));
    pickTime("Hora", "18:30");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(fact("Quando")).toBe("Dias úteis · 07:00");

    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar agendamento" }));

    expect(screen.queryByRole("group", { name: "Tipo de agendamento" })).not.toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it("com o agendamento sendo gravado o editor não muda", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));
    pickTime("Hora", "18:30");
    let release = () => {};
    net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "PUT") await new Promise<void>((resolve) => { release = resolve; });
      return api.authedFetch(path, init);
    });

    fireEvent.click(screen.getByRole("button", { name: "Salvar agendamento" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Salvar agendamento" })).toBeDisabled());
    pickTime("Hora", "20:00");

    expect(fact("Quando")).toBe("Dias úteis · 18:30");
    await act(async () => release());
  });

  it("um agendamento que não vale não se salva, e a recusa da API deixa o editor aberto", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));

    fireEvent.click(screen.getByRole("button", { name: "Uma vez" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Esse horário já passou.");
    expect(screen.getByRole("button", { name: "Salvar agendamento" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Repetir" }));
    pickTime("Hora", "18:30");
    api.failNext("PUT", "/api/requests/scheduled/agendada-1", 409, "scheduled_limit");
    fireEvent.click(screen.getByRole("button", { name: "Salvar agendamento" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Você já tem 20 tarefas agendadas ativas, o máximo permitido.");
    expect(screen.getByRole("button", { name: "Salvar agendamento" })).toBeEnabled();
  });

  it("Mais ações leva à edição da tarefa agendada", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");

    chooseAction("Editar");

    expect(router.push).toHaveBeenCalledWith("/user-1/execucoes/agendadas/agendada-1/editar");
  });

  it("Excluir pede confirmação, avisando que as execuções ficam na thread, e volta para as execuções", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");

    chooseAction("Excluir");
    const dialog = screen.getByRole("alertdialog", { name: "Excluir tarefa agendada" });
    expect(dialog).toHaveTextContent("Nada mais é agendado e a thread vai para Finalizadas; as execuções feitas continuam nela. A que estiver em andamento é cancelada, mas o que ela já começou ainda pode terminar.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(writes()).toHaveLength(0);

    chooseAction("Excluir");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Excluir" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/execucoes"));
    expect(writes()).toEqual([expect.objectContaining({ method: "DELETE", pathname: "/api/requests/scheduled/agendada-1" })]);
    expect(api.store.table("scheduled").has("agendada-1")).toBe(false);
  });

  it("o agendamento e o histórico vêm de uma leitura só", async () => {
    show();

    const history = await screen.findByRole("list", { name: /^Execuções/ });

    expect(within(history).getByRole("link")).toHaveAttribute("href", "/user-1/execucoes/execucao-1");
    expect(history).toHaveTextContent("Concluída40 s");
    expect(api.calls.filter((call) => call.method === "GET").map((call) => call.pathname)).toEqual(["/api/requests/scheduled/agendada-1"]);
  });

  it("o histórico diz qual tentativa cada execução é", async () => {
    const retried: ScheduledRunDto = { ...run, id: "execucao-2", attempt: 2, startedAt: "2026-12-04T10:05:00.000Z", finishedAt: "2026-12-04T10:05:40.000Z" };
    show({ ...parent, runs: [{ ...run, status: "failed", attempt: 1 }, retried] });

    const history = await screen.findByRole("list", { name: /^Execuções/ });

    const [second, first] = within(history).getAllByRole("listitem");
    expect(second).toHaveTextContent("Tentativa 2 de 4");
    expect(first).toHaveTextContent("Tentativa 1 de 4");
  });

  it("a de uma vez que espera uma nova tentativa continua se relendo, sem horário marcado", async () => {
    const waiting: ScheduledTaskDto = {
      ...parent, status: "queued", runs: [], updatedAt: "2026-12-07T12:00:00.000Z",
      schedule: { ...WEEKDAYS_AT_SEVEN, mode: "once", date: "2026-12-07", time: "09:00" },
    };
    show(waiting);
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
      "/user-1/execucoes/execucao-nova-1",
      "/user-1/execucoes/execucao-1",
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

  it("Executar agora sem pedidos grátis diz o motivo, com o total, e leva a Modelos e agentes", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    const text = "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Modelos e agentes para continuar.";
    api.failNext("POST", "/api/requests/scheduled/agendada-1/runs", 403, "free_limit_reached", text);

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(text);
    expect(within(alert).getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", "/user-1/modelos-e-agentes");
    expect(screen.getByRole("button", { name: "Executar agora" })).toBeEnabled();
  });

  it("Executar agora com pedidos demais em andamento diz o motivo, sem atalho para Provedores", async () => {
    show();
    await screen.findByText("Dias úteis · 07:00");
    const text = "Você já tem 10 pedidos em andamento. Espere um deles terminar, ou cancele algum, e tente de novo.";
    api.failNext("POST", "/api/requests/scheduled/agendada-1/runs", 429, "open_run_limit", text);

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(text);
    expect(within(alert).queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Executar agora" })).toBeEnabled();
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

  // O relogio e simulado, mas o trabalho nao: ~105 s simulados avancam o relogio de 1 s da tela e a releitura de 3 s, uma
  // renderizacao por batida: 0,7 s de CPU numa maquina livre e 4 a 5 s com a CPU disputada, ao pe do limite padrao de 5 s. O teste nao espera nada.
  it("aguardando o horário, nota sem pressa que a execução começou; a de uma vez termina e para de se reler", { timeout: 20_000 }, async () => {
    const once: ScheduledTaskDto = { ...parent, schedule: { ...WEEKDAYS_AT_SEVEN, mode: "once", date: "2026-12-07", time: "10:01" }, runs: [] };
    show(once);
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

  /** A de uma vez que já rodou: nada dela se relê sozinho. */
  const done: ScheduledTaskDto = {
    ...parent, status: "completed", runs: [],
    schedule: { ...WEEKDAYS_AT_SEVEN, mode: "once", date: "2026-12-07", time: "09:00" },
  };
  const READ_BEHIND = "Não foi possível atualizar a tela. Tentando de novo…";

  it("Executar agora aceito com a releitura em falha avisa e relê sozinho, sem pedir outra execução", async () => {
    show(done);
    await screen.findByText("Uma vez, 7 dez · 09:00");
    api.failNext("GET", "/api/requests/scheduled/agendada-1", 500);

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(READ_BEHIND);

    await act(() => vi.advanceTimersByTimeAsync(AGENT_REQUEST_POLL_MS));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("o agendamento salvo com a releitura em falha avisa até a leitura voltar, sem gravar de novo", async () => {
    show(done);
    await screen.findByText("Uma vez, 7 dez · 09:00");
    fireEvent.click(screen.getByRole("button", { name: "Alterar agendamento" }));
    pickTime("Hora", "18:30");
    api.failNext("GET", "/api/requests/scheduled/agendada-1", 500);

    fireEvent.click(screen.getByRole("button", { name: "Salvar agendamento" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(READ_BEHIND);

    await act(() => vi.advanceTimersByTimeAsync(AGENT_REQUEST_POLL_MS));

    await screen.findByText("Uma vez, 7 dez · 18:30");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(writes()).toHaveLength(1);
  });

  it.each([
    ["com o retrato antigo", null],
    ["com uma recusa", 404],
  ])("a primeira leitura que chega depois de outra mais nova, %s, é descartada", async (_, status) => {
    let release = () => {};
    net.authedFetch.mockImplementationOnce(async (path: string, init?: RequestInit) => {
      if (status) api.failNext("GET", "/api/requests/scheduled/agendada-1", status);
      // A API falsa responde já (o retrato é o de agora); a tela só recebe depois do `release`.
      const response = api.authedFetch(path, init);
      response.catch(() => {});
      await new Promise<void>((resolve) => { release = resolve; });
      return response;
    });
    show(done);

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Em execução"));
    await act(async () => release());

    expect(screen.getByRole("status")).toHaveTextContent("Em execução");
    expect(screen.getByRole("button", { name: "Executando…" })).toBeDisabled();
    expect(screen.getByRole("list", { name: /^Execuções/ })).toBeInTheDocument();
    expect(screen.queryByText("Esta tarefa não tem agendamento.")).not.toBeInTheDocument();
  });

  it("uma tarefa agendada sem agendamento avisa, sem inventar um", async () => {
    show(scheduledFixture({ id: "antiga", name: "Antiga", schedule: WEEKDAYS_AT_SEVEN }), []);

    expect(await screen.findByText("Esta tarefa não tem agendamento.")).toBeInTheDocument();
    expect(screen.queryByText("Quando", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("a leitura que falha avisa, sem dizer que não há execuções", async () => {
    api = createFakeApi({ areas: [scheduledTasksArea], seed: { scheduled: [parent] } });
    api.failNext("GET", "/api/requests/scheduled/agendada-1", 500);
    net.authedFetch.mockImplementation(api.authedFetch);
    render(<ScheduledTaskDetailView userId="user-1" task={parent} routes={scheduledRoutes("user-1", parent.id)} onPull={async () => {}} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o agendamento e as execuções.");
    expect(screen.queryByText("Nenhuma execução ainda.")).not.toBeInTheDocument();
  });
});

describe("a tarefa agendada que aguarda ativação (ADR 0081)", () => {
  /** A linha de status sob o título (a primeira região de status da tela). */
  const statusLine = () => screen.getAllByRole("status")[0] as HTMLElement;
  const waiting = scheduledFixture({ id: "agendada-2", status: "awaiting_activation", name: "Resumo da noite", schedule: WEEKDAYS_AT_SEVEN });

  it("diz que aguarda, não promete execução nenhuma e ativa", async () => {
    show(waiting);

    expect(await screen.findByText("Alterar agendamento")).toBeInTheDocument();
    expect(statusLine()).toHaveTextContent("Aguardando sua ativação");
    expect(fact("Quando")).not.toBe("");
    expect(screen.queryByText("Próxima execução", { selector: "dt" })).toBeNull();
    expect(screen.queryByText("Depois", { selector: "dt" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ativar" }));

    await waitFor(() => expect(statusLine()).toHaveTextContent("Aguardando execução"));
    expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
    expect(fact("Próxima execução")).not.toBe("");
  });

  it("Executar agora roda uma vez e a tarefa segue aguardando", async () => {
    show(waiting);
    await screen.findByText("Alterar agendamento");

    fireEvent.click(screen.getByRole("button", { name: "Executar agora" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Executando…" })).toBeDisabled());
    expect(statusLine()).toHaveTextContent("Aguardando sua ativação");
    expect(screen.getByRole("button", { name: "Ativar" })).toBeInTheDocument();
  });
});
