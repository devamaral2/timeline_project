import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DeployRunSnapshot, DeploySession, DeployStepState, TaskDto } from "@repo/contracts";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import {
  advanceDeployRun, appendDeployLog, deployArea, deployLogRow, deployLogSize, deployRunFixture, deployRunRow, deployStepFixture,
} from "@/test/fake-api/deploy";
import { taskFixture } from "@/test/fake-api/tasks";

/**
 * O painel de log simples da etapa escolhida (spec #249, ticket #253): o texto em mono, relido enquanto a etapa roda,
 * dentro da gaveta aberta, abaixo da lista de etapas. O polimento (cores, hora, "Ao vivo", seguir) é do ticket seguinte.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/user-1/tarefas/deploy-1" }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { DeployTaskDetailView } = await import("./DeployTaskDetailView");

let api: FakeApi;
const at = (time: string) => `2026-12-04T${time}.000Z`;
const step = (id: string, state: DeployStepState, extra: Partial<DeployRunSnapshot["sessions"][number]["steps"][number]> = {}) =>
  deployStepFixture({ id, name: id, state, ...extra });
const session = (id: string, title: string, steps: ReturnType<typeof step>[]): DeploySession => ({ id, title, steps });

function runningRun(logBytes = 0): DeployRunSnapshot {
  return deployRunFixture({
    sessions: [
      session("checks", "Verificações", [step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40"), logBytes: 14 })]),
      session("unit-build", "Unit e build", [
        step("unit", "running", { startedAt: at("13:01:20"), logBytes }),
        step("build", "pending"),
      ]),
    ],
  });
}

function seed(snapshot: DeployRunSnapshot, logs: ReturnType<typeof deployLogRow>[]) {
  api = createFakeApi({ areas: [deployArea], seed: { deployRuns: [deployRunRow("deploy-1", snapshot)], deployLogs: logs } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return taskFixture({
    id: "deploy-1", actor: "agent", kind: "deploy", status: snapshot.status, name: "Deploy braid 04/12/2026 10:00:05",
    createdAt: at("13:00:05"), updatedAt: at("13:00:05"), startedAt: at("13:00:05"), ...({} as Partial<TaskDto>),
  });
}

const view = (task: TaskDto) => render(<DeployTaskDetailView userId="user-1" task={task} onChanged={async () => {}} onPull={async () => {}} />);
const logReads = (stepId: string) => api.calls.filter((call) => call.pathname === `/api/tasks/deploy-1/deploy/steps/${stepId}/log`);
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(at("13:03:05")));
});
afterEach(() => vi.useRealTimers());

test("a etapa escolhida mostra o log dela em mono, numa região nomeada dentro da gaveta aberta", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["> vitest run\n", "3 testes\n"])]));

  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region.querySelector("pre")?.textContent).toBe("> vitest run\n3 testes\n"));
  const drawer = screen.getByRole("list", { name: "Etapas de Unit e build" }).closest("li");
  expect(drawer).toContainElement(region);
  expect(logReads("unit")[0]?.query.offset).toBe("0");
});

test("escolher outra etapa mostra o log dela e não o da anterior, e o nome do botão da etapa não muda", async () => {
  view(seed(runningRun(), [
    deployLogRow("deploy-1", "unit", ["log do unit\n"]),
    deployLogRow("deploy-1", "biome", ["log do biome\n"]),
  ]));
  await screen.findByRole("region", { name: "Log de unit" });
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  const biome = await screen.findByRole("button", { name: /biome/ });
  expect(biome).toHaveAccessibleName(/^biome/);
  fireEvent.click(biome);

  const region = await screen.findByRole("region", { name: "Log de biome" });
  await waitFor(() => expect(region).toHaveTextContent("log do biome"));
  expect(screen.queryByText(/log do unit/)).not.toBeInTheDocument();
  expect(logReads("biome")[0]?.query.offset).toBe("0");
});

test("a etapa que roda é relida a cada 2 s a partir do deslocamento já lido, e o texto novo entra no fim", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("linha 1"));

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);

  await waitFor(() => expect(region.querySelector("pre")?.textContent).toBe("linha 1\nlinha 2\n"));
  const offsets = logReads("unit").map((call) => call.query.offset);
  expect(offsets.slice(0, 2)).toEqual(["0", "8"]);
  expect(offsets.filter((offset) => offset === "0")).toHaveLength(1);
});

test("o texto lido não é baixado de novo: cada leitura pede só o que passou do deslocamento", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["aaa\n"])]));
  await waitFor(() => expect(logReads("unit")).toHaveLength(1));
  await tick(2000);
  await tick(2000);

  const bodies = logReads("unit").map((call) => call.query.offset);
  expect(bodies).toEqual(["0", "4", "4"]);
  expect(screen.getByRole("region", { name: "Log de unit" }).querySelector("pre")?.textContent).toBe("aaa\n");
});

test("quando a etapa termina, uma última leitura traz o resto que o instantâneo declara, e depois a tela para de ler", async () => {
  view(seed(runningRun(), [deployLogRow("deploy-1", "unit", ["parte 1\n"])]));
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("parte 1"));

  appendDeployLog(api, "deploy-1", "unit", "parte 2\n");
  advanceDeployRun(api, "deploy-1", {
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [
      session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes: deployLogSize(api, "deploy-1", "unit") }), step("build", "passed")]),
    ],
  });
  await tick(3000);
  await waitFor(() => expect(region.querySelector("pre")?.textContent).toBe("parte 1\nparte 2\n"));

  const reads = logReads("unit").length;
  await tick(10_000);
  expect(logReads("unit")).toHaveLength(reads);
});

test("a etapa com o texto apagado pela retenção diz \"Log removido\" no lugar do texto e não lê mais", async () => {
  const removed = deployLogRow("deploy-1", "unit", [20], { removed: true });
  const finished = deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20"), logBytes: 20 })])],
  });
  view(seed(finished, [removed]));
  fireEvent.click(await screen.findByRole("button", { name: /Unit e build/ }));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("Log removido"));
  expect(region.querySelector("pre")).toBeNull();
  expect(region).not.toHaveTextContent("Sem log ainda");
  const reads = logReads("unit").length;
  await tick(10_000);
  expect(logReads("unit")).toHaveLength(reads);
});

test("a etapa sem texto que nunca teve log continua dizendo \"Sem log ainda\", mesmo na execução já limpa", async () => {
  const finished = deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "ok",
    sessions: [session("unit-build", "Unit e build", [step("unit", "passed", { startedAt: at("13:01:20"), finishedAt: at("13:02:20") })])],
  });
  view(seed(finished, []));
  fireEvent.click(await screen.findByRole("button", { name: /Unit e build/ }));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("Sem log ainda"));
  expect(region).not.toHaveTextContent("Log removido");
});

test("o log cortado pelo teto mostra um aviso no lugar do trecho que falta", async () => {
  const cut = deployLogRow("deploy-1", "unit", ["começo\n", 5000, "fim\n"], { cut: true });
  view(seed(runningRun(), [cut]));

  const region = await screen.findByRole("region", { name: "Log de unit" });

  await waitFor(() => expect(region).toHaveTextContent("começo"));
  expect(region.querySelector("pre")?.textContent).toMatch(/começo\n[\s\S]*cortad[\s\S]*\nfim\n/);
});

test("a etapa sem log ainda diz que não há log, e a falha numa leitura mantém o que está na tela e tenta de novo", async () => {
  const task = seed(runningRun(), [deployLogRow("deploy-1", "unit", ["linha 1\n"])]);
  view(task);
  const region = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(region).toHaveTextContent("linha 1"));

  api.failNext("GET", "/api/tasks/deploy-1/deploy/steps/unit/log", 500);
  await tick(2000);
  expect(await within(region).findByText(/Não foi possível ler o log/)).toBeInTheDocument();
  expect(region).toHaveTextContent("linha 1");

  appendDeployLog(api, "deploy-1", "unit", "linha 2\n");
  await tick(2000);
  await waitFor(() => expect(region.querySelector("pre")?.textContent).toBe("linha 1\nlinha 2\n"));
  expect(within(region).queryByText(/Não foi possível ler o log/)).not.toBeInTheDocument();
});

test("uma etapa que não começou mostra a mensagem de sem log", async () => {
  const snapshot = deployRunFixture({
    sessions: [session("checks", "Verificações", [step("biome", "pending")])],
  });
  view(seed(snapshot, []));
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  const region = await screen.findByRole("region", { name: "Log de biome" });

  expect(await within(region).findByText("Sem log ainda.")).toBeInTheDocument();
});
