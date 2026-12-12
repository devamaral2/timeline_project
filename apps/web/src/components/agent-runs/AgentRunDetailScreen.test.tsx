import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, FAKE_CANCEL_LATENCY_MS, runUpdate } from "@/test/fake-api/agent-runs";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { projectsArea } from "@/test/fake-api/projects";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { FakeEventSource } from "@/test/fake-event-source";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AgentRunDetailScreen } = await import("./AgentRunDetailScreen");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");

function install(seed: Parameters<typeof createFakeApi>[0]["seed"]) {
  api = createFakeApi({ areas: [agentRunsArea, projectsArea, tasksArea, artifactsArea], seed: { projects: [home], ...seed } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const runningRun = () => agentRunFixture({ id: "run-1", status: "running", projectId: "p-casa", prompt: "organize a semana" });
const log = [
  runUpdate("run-1", 1, "run.queued", { kind: "general-agent" }),
  runUpdate("run-1", 3, "message", { role: "user", text: "organize a semana" }),
  runUpdate("run-1", 4, "text", { delta: "Vou olhar as tarefas" }),
];
const conversation = () => screen.getByRole("list", { name: "Conversa da execução" });

beforeEach(() => {
  net.authedFetch.mockReset();
  FakeEventSource.install();
});
afterEach(() => FakeEventSource.uninstall());

test("recarregar no meio reconstroi a conversa e o texto em andamento e segue o stream do cursor, sem repetir", async () => {
  install({ "agent-runs": [runningRun()], "agent-run-updates": log });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);

  await waitFor(() => expect(FakeEventSource.last).toBeDefined());
  expect(FakeEventSource.last?.url).toBe("/api/agent-runs/run-1/stream?after=4");
  expect(within(conversation()).getByText("organize a semana")).toBeInTheDocument();
  expect(within(conversation()).getByText("Vou olhar as tarefas")).toBeInTheDocument();

  act(() => FakeEventSource.last?.open());
  expect(screen.getByText("Ao vivo")).toBeInTheDocument();
  act(() => {
    FakeEventSource.last?.push({ seq: 4, type: "text", data: { delta: "Vou olhar as tarefas" } });
    FakeEventSource.last?.push({ seq: 5, type: "text", data: { delta: " e os artefatos." } });
    FakeEventSource.last?.push({ seq: 6, type: "tool.started", data: { toolCallId: "t1", name: "create_task", args: {} } });
  });
  expect(within(conversation()).getAllByText(/Vou olhar as tarefas/)).toHaveLength(1);
  expect(within(conversation()).getByText("Vou olhar as tarefas e os artefatos.")).toBeInTheDocument();
  expect(within(conversation()).getByText("create_task")).toBeInTheDocument();

  act(() => FakeEventSource.last?.push({ seq: 7, type: "message", data: { role: "assistant", text: "Vou olhar as tarefas e os artefatos." } }));
  expect(within(conversation()).getAllByText("Vou olhar as tarefas e os artefatos.")).toHaveLength(1);
});

test("a execucao que acaba mostra o desfecho, lista as tarefas e os artefatos criados com link, e tira o cancelar", async () => {
  install({
    "agent-runs": [runningRun()],
    "agent-run-updates": log,
    tasks: [taskFixture({ id: "task-9", name: "Comprar pão", createdByRunId: "run-1" }), taskFixture({ id: "task-x", name: "De outra execução" })],
    artifacts: [artifactFixture({ id: "art-3", name: "Resumo da semana", createdByRunId: "run-1" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);
  await waitFor(() => expect(FakeEventSource.last).toBeDefined());
  expect(screen.getByRole("button", { name: "Cancelar execução" })).toBeInTheDocument();

  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "succeeded", projectId: "p-casa", finishedAt: "2026-12-11T12:00:09.000Z" }));
  act(() => FakeEventSource.last?.push({ seq: 5, type: "run.finished", data: { status: "succeeded", error: null } }));

  await screen.findByRole("link", { name: /Comprar pão/ });
  expect(screen.getByRole("link", { name: /Comprar pão/ })).toHaveAttribute("href", "/user-1/tarefas/task-9");
  expect(screen.getByRole("link", { name: /Resumo da semana/ })).toHaveAttribute("href", "/user-1/notas/art-3");
  expect(screen.queryByRole("link", { name: /De outra execução/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancelar execução" })).toBeNull();
  expect(screen.getAllByText("Concluída").length).toBeGreaterThan(0);
  // O texto que vinha aos poucos nao fica pendurado depois do fim.
  expect(document.querySelector("[data-draft]")).toBeNull();
});

test("cancelar uma execucao que roda em outro processo mostra 'pedido' com a espera maxima, nao 'cancelada'", async () => {
  install({ "agent-runs": [runningRun()], "agent-run-updates": log });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);
  await waitFor(() => expect(FakeEventSource.last).toBeDefined());

  fireEvent.click(screen.getByRole("button", { name: "Cancelar execução" }));

  expect(await screen.findByText(`Cancelamento pedido. O agente para em até ${FAKE_CANCEL_LATENCY_MS / 1000} s.`)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancelamento pedido" })).toBeDisabled();
  expect(screen.queryByText("Execução cancelada.")).toBeNull();
  expect(api.calls.filter((call) => call.method === "POST").map((call) => call.pathname)).toEqual(["/api/agent-runs/run-1/cancel"]);

  // Quando o worker enxerga o pedido, o stream traz o fim e a tela vira "Cancelada".
  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "cancelled", projectId: "p-casa" }));
  act(() => FakeEventSource.last?.push({ seq: 5, type: "run.finished", data: { status: "cancelled", error: null } }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull());
  expect(screen.getAllByText("Cancelada").length).toBeGreaterThan(0);
});

test("cancelar uma execucao que ainda esta na fila para na hora", async () => {
  install({ "agent-runs": [agentRunFixture({ id: "run-1", status: "queued", prompt: "organize" })], "agent-run-updates": [runUpdate("run-1", 1, "run.queued", { kind: "general-agent" })] });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Cancelar execução" }));

  expect(await screen.findByText("Execução cancelada.")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull());
});

test("execucao que falhou mostra o motivo; a que nao existe, o aviso", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-2", status: "failed", error: "Defina AGENT_LLM_PROVIDER", finishedAt: "2026-12-11T12:00:09.000Z" })],
    "agent-run-updates": [runUpdate("run-2", 1, "run.queued", {}), runUpdate("run-2", 2, "run.finished", { status: "failed", error: "Defina AGENT_LLM_PROVIDER" })],
  });
  const { unmount } = render(<AgentRunDetailScreen userId="user-1" runId="run-2" />);
  expect(await screen.findByText("Defina AGENT_LLM_PROVIDER")).toBeInTheDocument();
  expect(FakeEventSource.instances).toEqual([]);
  unmount();

  render(<AgentRunDetailScreen userId="user-1" runId="nao-existe" />);
  expect(await screen.findByText("Execução não encontrada.")).toBeInTheDocument();
});
