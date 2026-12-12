import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { default: TaskPage } = await import("./page");

let api: FakeApi;

function open(taskId: string) {
  return render(<TaskPage params={Promise.resolve({ userId: "user-1", taskId })} />);
}

beforeEach(() => {
  api = createFakeApi({
    areas: [tasksArea, requestsArea()],
    seed: {
      // A conversa da criacao antiga ainda e tarefa; a da criacao nova so existe como pedido (o id dela nao e de tarefa).
      tasks: [taskFixture({ id: "legacy-chat", actor: "agent", kind: "chat", status: "completed", name: "Conversa antiga" })],
      requests: [
        requestFixture({ id: "legacy-chat", kind: "chat", status: "completed", situation: "reviewed", title: "Conversa antiga" }),
        requestFixture({ id: "run-chat", kind: "chat", status: "completed", situation: "to_review", title: "Conversa nova" }),
        requestFixture({ id: "run-voice", kind: "request", status: "completed", title: "Voz" }),
      ],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
});

test("a tarefa de chat abre o detalhe da conversa, que le so o pedido", async () => {
  open("legacy-chat");

  expect(await screen.findByRole("heading", { level: 1, name: "Conversa antiga" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Conversa" })).toBeInTheDocument();
  expect(api.calls.filter((call) => call.pathname.startsWith("/api/requests")).length).toBeGreaterThan(0);
});

test("o id que e so de conversa (a tarefa responde 404) abre o detalhe da conversa", async () => {
  open("run-chat");

  expect(await screen.findByRole("heading", { level: 1, name: "Conversa nova" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Para revisar. Mudar situação" })).toBeInTheDocument();
});

test("o id que nao e tarefa nem conversa de chat segue dizendo que nao ha tarefa", async () => {
  open("nada");
  expect(await screen.findByText("Tarefa não encontrada.")).toBeInTheDocument();
});

test("o pedido que nao e conversa (a tarefa responde 404) tambem nao vira detalhe de conversa", async () => {
  open("run-voice");
  expect(await screen.findByText("Tarefa não encontrada.")).toBeInTheDocument();
});

test("a tarefa de agente que nao e conversa (agendada, execucao agendada, deploy, pedido) nao tem mais detalhe de tarefa: diz que nao ha tarefa", async () => {
  api = createFakeApi({
    areas: [tasksArea, requestsArea()],
    seed: {
      tasks: [
        taskFixture({ id: "cron-1", actor: "agent", kind: "cron", status: "waiting", name: "Resumo da manha" }),
        taskFixture({ id: "cron-run-1", actor: "agent", kind: "cron_run", status: "completed", name: "Resumo da manha" }),
        taskFixture({ id: "deploy-1", actor: "agent", kind: "deploy", status: "completed", name: "Deploy braid" }),
        taskFixture({ id: "req-1", actor: "agent", kind: "request", status: "running", name: "Pesquisar voos" }),
      ],
      requests: [requestFixture({ id: "req-1", kind: "request", status: "running", title: "Pesquisar voos" })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
  for (const id of ["cron-1", "cron-run-1", "deploy-1", "req-1"]) {
    const view = open(id);
    expect(await screen.findByText("Tarefa não encontrada.")).toBeInTheDocument();
    view.unmount();
  }
  expect(api.calls.filter((call) => /\/deploy(\/|$)|\/api\/requests\/scheduled/.test(call.pathname))).toEqual([]);
});
