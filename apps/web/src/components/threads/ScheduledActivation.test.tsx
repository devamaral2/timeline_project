import { MAX_ACTIVE_SCHEDULED_TASKS, type ThreadScheduleDetailDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunsArea, FAKE_ROUTINE_RULE } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { scheduledFixture, scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
import { threadFixture, threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";

/** A tarefa agendada que aguarda ativação (ADR 0081) na lista de execuções e no detalhe da thread. */

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ThreadsScreen } = await import("./ThreadsScreen");
const { ThreadDetailScreen } = await import("./ThreadDetailScreen");

const WAITING = "Aguardando sua ativação";
const awaitingActivation: ThreadScheduleDetailDto = {
  mode: "repeat", nextRunAt: null, awaitingActivation: true, rule: FAKE_ROUTINE_RULE, description: "Resuma os e-mails", agentName: "Resumo",
};

let api: FakeApi;

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea, scheduledTasksArea],
    seed: {
      projects: [projectFixture("p-casa", "Casa")],
      "agent-threads": [threadFixture({ id: "waiting-1", kind: "routine", title: "Resumo dos e-mails", projectId: "p-casa", schedule: awaitingActivation })],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const activations = () => api.calls.filter((call) => call.method === "POST" && call.pathname.endsWith("/activation"));
const openRoutines = async () => fireEvent.click(await screen.findByRole("tab", { name: /^Rotinas,/ }));

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("a lista diz que a tarefa aguarda a ativação, e o botão Ativar a ativa sem abrir a thread", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await openRoutines();

  expect(screen.getByText(WAITING)).toBeInTheDocument();
  expect(screen.queryByText("Agendada")).toBeNull();
  const button = screen.getByRole("button", { name: "Ativar Resumo dos e-mails" });
  // O botão não pode ficar dentro do link da linha.
  expect(button.closest("a")).toBeNull();
  fireEvent.click(button);

  await waitFor(() => expect(screen.queryByText(WAITING)).toBeNull());
  expect(activations()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: /^Ativar/ })).toBeNull();
  expect(screen.getByText("Agendada")).toBeInTheDocument();
});

test("com o teto de ativas cheio, a lista diz o motivo e a tarefa segue aguardando", async () => {
  install({
    scheduled: Array.from({ length: MAX_ACTIVE_SCHEDULED_TASKS }, (_, index) => scheduledFixture({ id: `ativa-${index}`, schedule: FAKE_ROUTINE_RULE })),
  });
  render(<ThreadsScreen userId="user-1" />);
  await openRoutines();

  fireEvent.click(screen.getByRole("button", { name: "Ativar Resumo dos e-mails" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(`Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas`);
  expect(screen.getByText(WAITING)).toBeInTheDocument();
});

test("o detalhe da thread diz que aguarda, não mostra próximo disparo e ativa", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="waiting-1" />);

  expect(await screen.findByText(WAITING)).toBeInTheDocument();
  expect(screen.queryByText("Próximo disparo")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ativar" }));

  expect(await screen.findByText("Próximo disparo")).toBeInTheDocument();
  expect(screen.queryByText(WAITING)).toBeNull();
  expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
});
