import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseValue, fieldValue, getField, pickTime, setField } from "@/components/edit/edit-test-helpers";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { agentsArea, agentsFixture } from "@/test/fake-api/agents";
import { scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

const back = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back }),
  useSearchParams: () => new URLSearchParams(),
}));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { TaskCreateRoute } = await import("./TaskCreateRoute");

let api: FakeApi;

const posts = () => api.calls.filter((call) => call.method === "POST");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

/** Abre a tela de nova tarefa e escolhe a tarefa agendada no tipo. */
async function openScheduled() {
  const view = render(<TaskCreateRoute userId="user-1" />);
  await screen.findByRole("heading", { level: 1, name: "Nova tarefa" });
  chooseValue("Tipo", "cron");
  return view;
}

/** O texto de um fato do agendamento ("Quando", "Próxima execução", "Depois"). */
function fact(label: string): string {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? "";
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Segunda-feira, 7 de dezembro de 2026, 10:00 em São Paulo.
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
  back.mockReset();
  Object.defineProperty(window.history, "length", { configurable: true, value: 2 });
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Sao_Paulo" } as Intl.ResolvedDateTimeFormatOptions);
  api = createFakeApi({ areas: [tasksArea, scheduledTasksArea], seed: { tasks: [] } });
  net.authedFetch.mockImplementation(api.authedFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a tarefa agendada na tela de nova tarefa", () => {
  it("é um dos tipos: leva o título digitado e dá para voltar a uma tarefa comum", async () => {
    render(<TaskCreateRoute userId="user-1" />);
    await screen.findByRole("heading", { level: 1, name: "Nova tarefa" });
    setField("Título", "Resumo da manhã");

    chooseValue("Tipo", "cron");

    expect(getField("Título")).toHaveValue("Resumo da manhã");
    expect(getField("Instrução")).toHaveValue("");
    expect(screen.queryByRole("combobox", { name: /^Status/ })).not.toBeInTheDocument();

    chooseValue("Tipo", "meal");

    expect(fieldValue("Tipo")).toBe("meal");
    expect(getField("Título")).toHaveValue("Resumo da manhã");
  });

  it("mostra a regra e as próximas três execuções antes de salvar, e acompanha o que muda", async () => {
    await openScheduled();

    expect(fact("Quando")).toBe("Todo dia · 07:00");
    expect(fact("Próxima execução")).toBe("Ter, 8 dez · 07:00");
    expect(fact("Depois")).toBe("Qua, 9 dez · 07:00Qui, 10 dez · 07:00");

    pickTime("Hora", "18:30");

    expect(fact("Quando")).toBe("Todo dia · 18:30");
    expect(fact("Próxima execução")).toBe("Seg, 7 dez · 18:30");
  });

  it("Salvar cria com nome, instrução e agendamento no fuso do aparelho, e volta", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Manaus" } as Intl.ResolvedDateTimeFormatOptions);
    await openScheduled();
    setField("Título", "Resumo da manhã");
    setField("Instrução", "Resuma o que está marcado para hoje.");

    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toMatchObject({ pathname: "/api/requests/scheduled", idempotencyKey: expect.any(String) });
    expect(posts()[0]?.body).toEqual({
      name: "Resumo da manhã",
      description: "Resuma o que está marcado para hoje.",
      schedule: {
        mode: "repeat", date: "2026-12-07", time: "07:00", frequency: "daily", interval: 1,
        weekdays: 0b0111110, monthDay: 7, expression: "0 7 * * 1-5", timeZone: "America/Manaus",
      },
    });
  });

  it("sem nome e sem instrução não envia, e os campos avisam", async () => {
    await openScheduled();

    save();

    expect(await screen.findByText("Dê um nome à tarefa agendada.")).toBeInTheDocument();
    expect(screen.getByText("Escreva a instrução para a IA.")).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it("um agendamento que não vale avisa na hora e não é enviado", async () => {
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");

    fireEvent.click(screen.getByRole("button", { name: "Cron" }));
    setField("Expressão cron", "*/5 * * * *");

    expect(screen.getByRole("alert")).toHaveTextContent("Deixe pelo menos 15 minutos entre uma execução e outra.");
    expect(fact("Próxima execução")).toBe("nenhuma");

    save();

    expect(posts()).toHaveLength(0);
    expect(back).not.toHaveBeenCalled();
  });

  it.each([
    [409, "scheduled_limit", "Você já tem 20 tarefas agendadas ativas, o máximo permitido."],
    // A mesma `Idempotency-Key` ainda em andamento também responde 409.
    [409, undefined, "O envio anterior ainda está sendo processado. Tente salvar de novo em instantes."],
    [403, undefined, "Você não tem permissão para criar tarefas agendadas."],
    [422, undefined, "O envio anterior pode ter criado a tarefa. Confira a lista de tarefas antes de tentar de novo."],
    [500, undefined, "Não foi possível criar a tarefa agendada. Tente novamente."],
  ])("a recusa %i (%s) da API vira a mensagem, e o que foi digitado fica", async (status, code, message) => {
    api.failNext("POST", "/api/requests/scheduled", status, code);
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");

    save();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(getField("Instrução")).toHaveValue("Resuma.");
    expect(back).not.toHaveBeenCalled();
  });

  /** Segura a resposta de todo POST até `release`. */
  function holdPost() {
    const held = { release: () => {} };
    net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") await new Promise<void>((resolve) => { held.release = resolve; });
      return api.authedFetch(path, init);
    });
    return held;
  }

  it("com a criação a caminho o tipo não muda; depois de uma falha, volta a mudar", async () => {
    api.failNext("POST", "/api/requests/scheduled", 500);
    const post = holdPost();
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");

    save();

    await waitFor(() => expect(getField("Tipo")).toBeDisabled());
    await act(async () => post.release());
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível criar a tarefa agendada.");
    expect(getField("Tipo")).toBeEnabled();
  });

  it("o mesmo envio repetido depois de uma falha vai de novo, com a mesma chave, mesmo com o horário já passado", async () => {
    api.failNext("POST", "/api/requests/scheduled", 500);
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");
    fireEvent.click(screen.getByRole("button", { name: "Uma vez" }));
    pickTime("Hora", "10:30");
    save();
    await screen.findByText("Não foi possível criar a tarefa agendada. Tente novamente.");

    vi.setSystemTime(new Date("2026-12-07T11:00:00-03:00"));
    save();

    // Quem decide é a API: se o primeiro envio criou a tarefa, a mesma chave devolve a resposta dele.
    await waitFor(() => expect(posts()).toHaveLength(2));
    const [first, again] = posts().map((call) => call.idempotencyKey);
    expect(again).toBe(first);
  });

  it("com a criação a caminho o que se mexe nos campos não entra", async () => {
    const post = holdPost();
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");

    save();
    await waitFor(() => expect(getField("Tipo")).toBeDisabled());
    setField("Instrução", "Outra coisa.");
    pickTime("Hora", "18:30");

    expect(getField("Instrução")).toHaveValue("Resuma.");
    expect(fact("Quando")).toBe("Todo dia · 07:00");
    await act(async () => post.release());
  });

  it("com a criação de uma tarefa comum a caminho o tipo também não muda", async () => {
    const post = holdPost();
    render(<TaskCreateRoute userId="user-1" />);
    await screen.findByRole("heading", { level: 1, name: "Nova tarefa" });
    setField("Título", "Comprar pão");

    save();

    await waitFor(() => expect(getField("Tipo")).toBeDisabled());
    await act(async () => post.release());
    await waitFor(() => expect(back).toHaveBeenCalled());
  });

  it.each([
    ["o intervalo", "daily", "Repetir a cada"],
    ["o dia do mês", "monthly", "Dia do mês"],
  ])("%s que não é inteiro não vai junto, escondido, quando o agendamento vira cron", async (_, frequency, label) => {
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");
    chooseValue("Frequência", frequency);
    setField(label, "1.5");

    fireEvent.click(screen.getByRole("button", { name: "Cron" }));
    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()[0]?.body).toMatchObject({ schedule: { mode: "cron", interval: 1, monthDay: 7 } });
  });

  it("o dia do mês que não é inteiro não vai junto quando a frequência deixa de ser mensal", async () => {
    await openScheduled();
    setField("Título", "Resumo");
    setField("Instrução", "Resuma.");
    chooseValue("Frequência", "monthly");
    setField("Dia do mês", "1.5");

    chooseValue("Frequência", "daily");
    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()[0]?.body).toMatchObject({ schedule: { frequency: "daily", monthDay: 7 } });
  });

  it("a edição de uma tarefa de pessoa não oferece o tipo agendado", async () => {
    const { TaskEditView } = await import("./TaskEditView");
    render(<TaskEditView task={taskFixture({ id: "ev-1" })} userId="user-1" onLeave={vi.fn()} />);

    fireEvent.click(getField("Tipo"));

    expect(screen.getByRole("listbox", { name: "Tipo" }).querySelector('[data-value="cron"]')).toBeNull();
  });
});

describe("o agente da tarefa agendada na criação", () => {
  const agentNames = () => within(screen.getByRole("listbox", { name: "Agente" })).getAllByRole("option").map((option) => option.textContent);

  /** Abre o formulário com os perfis que a API devolveria para quem está logado. */
  async function openWith(who: "owner" | "member") {
    api = createFakeApi({ areas: [tasksArea, scheduledTasksArea, agentsArea(agentsFixture(who))], seed: { tasks: [] } });
    net.authedFetch.mockImplementation(api.authedFetch);
    await openScheduled();
    await screen.findByRole("combobox", { name: /^Agente/ });
    setField("Título", "Resumo da manhã");
    setField("Instrução", "Resuma o que está marcado para hoje.");
  }

  it("começa em \"Escolher pelo pedido\" e a criação sem escolher não manda o campo", async () => {
    await openWith("owner");

    expect(fieldValue("Agente")).toBe("auto");
    expect(getField("Agente")).toHaveTextContent("Escolher pelo pedido");
    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()[0]?.body).not.toHaveProperty("agent");
  });

  it("o agente escolhido vai no corpo da criação", async () => {
    await openWith("owner");

    chooseValue("Agente", "refeicoes");
    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()[0]?.body).toMatchObject({ name: "Resumo da manhã", agent: "refeicoes" });
  });

  it("voltar a \"Escolher pelo pedido\" tira o agente do corpo", async () => {
    await openWith("owner");

    chooseValue("Agente", "refeicoes");
    chooseValue("Agente", "auto");
    save();

    await waitFor(() => expect(back).toHaveBeenCalled());
    expect(posts()[0]?.body).not.toHaveProperty("agent");
  });

  it("o dono escolhe entre todos os perfis que a API lista, com os rótulos dela", async () => {
    await openWith("owner");

    fireEvent.click(getField("Agente"));

    expect(agentNames()).toEqual(["Escolher pelo pedido", "Entidades", "Refeições", "E-mail e treinos", "WhatsApp", "Geral"]);
  });

  it("quem não é o dono só vê os perfis que a API lista para ele", async () => {
    await openWith("member");

    fireEvent.click(getField("Agente"));

    expect(agentNames()).toEqual(["Escolher pelo pedido", "Entidades", "Refeições", "Geral"]);
  });

  it("sem perfil nenhum neste ambiente o seletor não aparece", async () => {
    api = createFakeApi({ areas: [tasksArea, scheduledTasksArea, agentsArea([])], seed: { tasks: [] } });
    net.authedFetch.mockImplementation(api.authedFetch);
    await openScheduled();
    await waitFor(() => expect(api.calls.some((call) => call.pathname === "/api/requests/agents")).toBe(true));

    expect(screen.queryByRole("combobox", { name: /^Agente/ })).not.toBeInTheDocument();
  });
});
