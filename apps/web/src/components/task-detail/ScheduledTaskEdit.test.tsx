import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import type { Schedule, ScheduledTaskDto } from "@repo/contracts";
import { getField, pickDate, setField } from "@/components/edit/edit-test-helpers";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { scheduledFixture, scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";

const router = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams() }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ScheduledTaskEditScreen } = await import("@/components/agent-runs/scheduled/ScheduledTaskScreens");

/** Uma vez, em 1 de dezembro, às 07:00 de São Paulo: já passou. */
const LAST_WEEK: Schedule = {
  mode: "once", date: "2026-12-01", time: "07:00", frequency: "daily", interval: 1,
  weekdays: 0b0111110, monthDay: 1, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

const finished: ScheduledTaskDto = scheduledFixture({
  id: "agendada-1",
  status: "completed",
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: LAST_WEEK,
});

const PATH = "/api/requests/scheduled/agendada-1";

let api: FakeApi;

const puts = () => api.calls.filter((call) => call.method === "PUT");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
const stored = () => api.store.table<ScheduledTaskDto>("scheduled").get("agendada-1");

async function open() {
  render(<ScheduledTaskEditScreen userId="user-1" scheduleId="agendada-1" />);
  await screen.findByRole("heading", { level: 1, name: "Editar tarefa" });
}

/** O fuso do aparelho. Simulado antes do relogio falso, que guarda uma copia do `Intl` de quando liga. */
const deviceZone = (timeZone: string) => ({ timeZone }) as Intl.ResolvedDateTimeFormatOptions;
let timeZone: MockInstance<Intl.DateTimeFormat["resolvedOptions"]>;

beforeEach(() => {
  timeZone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue(deviceZone("America/Sao_Paulo"));
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Segunda-feira, 7 de dezembro de 2026, 10:00 em São Paulo.
  vi.setSystemTime(new Date("2026-12-07T10:00:00-03:00"));
  router.replace.mockReset();
  api = createFakeApi({ areas: [scheduledTasksArea], seed: { scheduled: [finished] } });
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

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/execucoes/threads/agendada-1"));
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
    timeZone.mockReturnValue(deviceZone("America/Manaus"));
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
