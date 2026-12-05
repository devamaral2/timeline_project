import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceDeployRun, deployArea, deployRunFixture, deployRunRow, deployStepFixture } from "@/test/fake-api/deploy";
import { requestsArea } from "@/test/fake-api/requests";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) }));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { default: TaskPage } = await import("./page");

const ID = "01HZX4R5Q7M8N9P0T1V2W3Y4Z6";
let api: FakeApi;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-04T13:03:05Z"));
  const running = deployRunFixture({
    sessions: [{ id: "checks", title: "Verificações", steps: [deployStepFixture({ id: "biome", state: "running", startedAt: "2026-12-04T13:00:10.000Z" })] }],
  });
  api = createFakeApi({
    areas: [tasksArea, requestsArea(), deployArea],
    seed: {
      tasks: [taskFixture({ id: ID, actor: "agent", kind: "deploy", status: "running", name: "Deploy braid 04/12/2026 10:00:05", startedAt: "2026-12-04T13:00:05.000Z" })],
      deployRuns: [deployRunRow(ID, running)],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
});

afterEach(() => vi.useRealTimers());

test("a tarefa de deploy abre o detalhe de deploy, que não passa pela leitura de pedido, e a releitura traz o fim da tarefa", async () => {
  render(<TaskPage params={Promise.resolve({ userId: "user-1", taskId: ID })} />);

  expect(await screen.findByRole("heading", { level: 1, name: "Deploy braid 04/12/2026 10:00:05" })).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "0 de 1 etapa" })).toBeInTheDocument();
  expect(api.calls.some((call) => call.pathname.startsWith("/api/requests"))).toBe(false);

  advanceDeployRun(api, ID, { status: "failed", finishedAt: "2026-12-04T13:04:00.000Z", conclusion: "O typecheck falhou." });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

  expect(await screen.findByRole("region", { name: "Falha" })).toBeInTheDocument();
  expect(api.calls.filter((call) => call.pathname === `/api/tasks/${ID}`).length).toBeGreaterThan(1);
});

test("a releitura da tarefa que falha no meio da execução não derruba o detalhe: fica o aviso e a próxima batida segue", async () => {
  render(<TaskPage params={Promise.resolve({ userId: "user-1", taskId: ID })} />);
  expect(await screen.findByRole("heading", { level: 1, name: "Deploy braid 04/12/2026 10:00:05" })).toBeInTheDocument();

  api.failNext("GET", `/api/tasks/${ID}`, 503);
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

  expect(screen.getByRole("heading", { level: 1, name: "Deploy braid 04/12/2026 10:00:05" })).toBeInTheDocument();
  expect(screen.queryByText("Não foi possível carregar a tarefa. Tente novamente.")).not.toBeInTheDocument();
  expect(await screen.findByText("Não foi possível atualizar a tarefa. Tente novamente.")).toBeInTheDocument();

  advanceDeployRun(api, ID, { status: "failed", finishedAt: "2026-12-04T13:04:00.000Z", conclusion: "O typecheck falhou." });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(await screen.findByRole("region", { name: "Falha" })).toBeInTheDocument();
  expect(screen.queryByText("Não foi possível atualizar a tarefa. Tente novamente.")).not.toBeInTheDocument();
});
