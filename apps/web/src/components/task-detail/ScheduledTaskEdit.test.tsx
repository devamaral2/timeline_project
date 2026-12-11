import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schedule, TaskDto } from "@repo/contracts";
import { chooseValue, fieldValue, getField, pickDate, setField } from "@/components/edit/edit-test-helpers";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { agentsArea, agentsFixture } from "@/test/fake-api/agents";
import { scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams() }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { TaskEditRoute } = await import("./TaskEditRoute");

/** Uma vez, em 1 de dezembro, às 07:00 de São Paulo: já passou. */
const LAST_WEEK: Schedule = {
  mode: "once", date: "2026-12-01", time: "07:00", frequency: "daily", interval: 1,
  weekdays: 0b0111110, monthDay: 1, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

const finished: TaskDto = taskFixture({
  id: "agendada-1",
  actor: "agent",
  kind: "cron",
  status: "completed",
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: LAST_WEEK,
});

const PATH = "/api/requests/scheduled/agendada-1";

let api: FakeApi;

const puts = () => api.calls.filter((call) => call.method === "PUT");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
const stored = () => api.store.table<TaskDto>("tasks").get("agendada-1");

async function open() {
  render(<TaskEditRoute userId="user-1" taskId="agendada-1" />);
  await screen.findByRole("heading", { level: 1, name: "Editar tarefa" });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Segunda-feira, 7 de dezembro de 2026, 10:00 em São Paulo.
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
  router.replace.mockReset();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Sao_Paulo" } as Intl.ResolvedDateTimeFormatOptions);
  api = createFakeApi({ areas: [tasksArea, scheduledTasksArea], seed: { tasks: [finished] } });
  net.authedFetch.mockImplementation(api.authedFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a edição da tarefa agendada", () => {
  it("abre com o que está gravado e salva o nome sem reclamar do horário que já passou", async () => {
    await open();
    expect(getField("Título")).toHaveValue("Resumo da manhã");
    expect(getField("Instrução")).toHaveValue("Resuma o que está marcado para hoje.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    setField("Título", "Resumo da tarde");
    setField("Instrução", "Resuma o que ficou para amanhã.");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/tarefas/agendada-1"));
    expect(puts()).toEqual([expect.objectContaining({
      pathname: PATH,
      body: {
        name: "Resumo da tarde",
        description: "Resuma o que ficou para amanhã.",
        projectId: finished.project.id,
        schedule: LAST_WEEK,
      },
    })]);
    expect(stored()).toMatchObject({ name: "Resumo da tarde", status: "completed" });
  });

  it("um horário novo, no fuso do aparelho, faz a encerrada voltar a aguardar", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "America/Manaus" } as Intl.ResolvedDateTimeFormatOptions);
    await open();

    pickDate("Data", "2026-12-09");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).toMatchObject({ schedule: { ...LAST_WEEK, date: "2026-12-09", timeZone: "America/Manaus" } });
    expect(stored()).toMatchObject({ status: "queued" });
  });

  it("um agendamento que não vale e um campo vazio não são enviados", async () => {
    await open();

    pickDate("Data", "2026-12-02");
    expect(screen.getByRole("alert")).toHaveTextContent("Esse horário já passou.");
    setField("Título", "  ");
    save();

    expect(await screen.findByText("Dê um nome à tarefa agendada.")).toBeInTheDocument();
    expect(puts()).toHaveLength(0);
  });

  it.each([
    [409, "scheduled_limit", "Você já tem 20 tarefas agendadas ativas, o máximo permitido."],
    [403, undefined, "Você não tem permissão para editar tarefas agendadas."],
    [404, undefined, "Esta tarefa já não existe. Ela foi apagada em outro lugar."],
    [500, undefined, "Não foi possível salvar a tarefa agendada. Tente novamente."],
  ])("a recusa %i da API vira a mensagem, e o que foi digitado fica", async (status, code, message) => {
    api.failNext("PUT", PATH, status, code);
    await open();
    setField("Título", "Outro");

    save();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(getField("Título")).toHaveValue("Outro");
    expect(router.replace).not.toHaveBeenCalled();
  });

});

describe("o agente na edição da tarefa agendada", () => {
  /** A tarefa gravada com (ou sem) perfil, e os perfis que a API lista para quem está logado. */
  async function openWith(agent: TaskDto["agent"], listed = agentsFixture("owner")) {
    api = createFakeApi({
      areas: [tasksArea, scheduledTasksArea, agentsArea(listed)],
      seed: { tasks: [{ ...finished, ...(agent ? { agent } : {}) }] },
    });
    net.authedFetch.mockImplementation(api.authedFetch);
    await open();
    await screen.findByRole("combobox", { name: /^Agente/ });
  }

  it("abre com o agente gravado, e salvar só o nome o mantém", async () => {
    await openWith("email");

    expect(fieldValue("Agente")).toBe("email");
    expect(getField("Agente")).toHaveTextContent("E-mail e treinos");
    setField("Título", "Resumo da tarde");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).toMatchObject({ name: "Resumo da tarde", agent: "email" });
    expect(stored()?.agent).toBe("email");
  });

  it("trocar o agente grava o novo", async () => {
    await openWith("email");

    chooseValue("Agente", "geral");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).toMatchObject({ agent: "geral" });
    expect(stored()?.agent).toBe("geral");
  });

  it("\"Escolher pelo pedido\" tira o agente: o corpo vai sem o campo", async () => {
    await openWith("email");

    chooseValue("Agente", "auto");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).not.toHaveProperty("agent");
    expect(stored()?.agent).toBeUndefined();
  });

  it("a tarefa sem agente abre em \"Escolher pelo pedido\" e salva sem o campo", async () => {
    await openWith(undefined);

    expect(fieldValue("Agente")).toBe("auto");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).not.toHaveProperty("agent");
  });

  it("com o agente gravado fora da lista da API, o seletor some mas salvar não o apaga", async () => {
    const withAgent: TaskDto = { ...finished, agent: "email" };
    api = createFakeApi({ areas: [tasksArea, scheduledTasksArea, agentsArea([])], seed: { tasks: [withAgent] } });
    net.authedFetch.mockImplementation(api.authedFetch);
    await open();
    await waitFor(() => expect(api.calls.some((call) => call.pathname === "/api/requests/agents")).toBe(true));

    expect(screen.queryByRole("combobox", { name: /^Agente/ })).not.toBeInTheDocument();
    setField("Título", "Resumo da tarde");
    save();

    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(puts()[0]?.body).toMatchObject({ agent: "email" });
  });
});
