import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestDto, TaskDto } from "@repo/contracts";
import { createFakeApi } from "@/test/fake-api";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AgentTaskDetailView } = await import("./AgentTaskDetailView");

const parent: TaskDto = taskFixture({
  id: "agendada-1", actor: "agent", kind: "cron", status: "running", name: "Resumo da manhã", subtaskIds: ["execucao-1"],
});

const run: TaskDto = taskFixture({
  id: "execucao-1", actor: "agent", kind: "cron_run", status: "completed", name: "Resumo da manhã", parentTaskId: parent.id,
});

function show(change: Partial<RequestDto>, task: TaskDto = run) {
  const request = requestFixture({ id: task.id, kind: "cron_run", title: task.name, ...change });
  const api = createFakeApi({ areas: [tasksArea, requestsArea()], seed: { tasks: [parent, task], requests: [request] } });
  net.authedFetch.mockImplementation(api.authedFetch);
  const onChanged = vi.fn(async () => {});
  render(<AgentTaskDetailView userId="user-1" task={{ ...task, status: request.status }} onChanged={onChanged} onPull={async () => {}} />);
  return { api, onChanged };
}

beforeEach(() => {
  net.authedFetch.mockReset();
});

describe("o detalhe de uma execução agendada", () => {
  it("mostra a resposta, o resultado da consulta e o que a execução criou, sem barra de resposta", async () => {
    show({
      status: "completed",
      message: "Hoje há **duas** tarefas.",
      steps: [{ id: "passo-1", agent: "read", label: "Consultar", status: "completed", result: { columns: ["nome"], rows: [["Reunião"]], truncated: false } }],
      entities: [{ kind: "task", id: "tarefa-9", name: "Ligar para o banco", operation: "create", linkedTo: [] }],
    });

    const answer = await screen.findByRole("region", { name: "Resposta" });
    expect(answer).toHaveTextContent("Hoje há duas tarefas.");
    expect(within(answer).getByRole("cell", { name: "Reunião" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ligar para o banco/ })).toHaveAttribute("href", expect.stringContaining("tarefa-9"));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancelar/ })).not.toBeInTheDocument();
  });

  it("dá nome ao tipo no lugar do código", async () => {
    show({ status: "completed" });

    expect(await screen.findByText("execução da cron")).toBeInTheDocument();
    expect(screen.queryByText("cron_run")).not.toBeInTheDocument();
  });

  it("diz qual tentativa a execução é", async () => {
    show({ status: "failed" }, { ...run, attempt: 3 });

    expect(await screen.findByText("Tentativa 3 de 4")).toBeInTheDocument();
  });

  it("cancela a execução em andamento", async () => {
    const { api, onChanged } = show({ status: "running" });

    fireEvent.click(await screen.findByRole("button", { name: "Cancelar execução" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancelar execução" })).not.toBeInTheDocument());
    expect(screen.getByText("Cancelado")).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests/execucao-1/cancel")).toBe(true);
    expect(onChanged).toHaveBeenCalled();
  });

  it("o cancelamento que falha avisa e mantém o botão", async () => {
    const { api } = show({ status: "running" });
    api.failNext("POST", "/api/requests/execucao-1/cancel", 500);

    fireEvent.click(await screen.findByRole("button", { name: "Cancelar execução" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível cancelar a execução. Tente novamente.");
    expect(screen.getByRole("button", { name: "Cancelar execução" })).toBeEnabled();
  });
});
