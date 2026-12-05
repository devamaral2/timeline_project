import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DeployRunSnapshot, DeploySession, DeployStepState, TaskDto } from "@repo/contracts";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceDeployRun, deployArea, deployRunFixture, deployRunRow, deployStepFixture } from "@/test/fake-api/deploy";
import { taskFixture } from "@/test/fake-api/tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/user-1/tarefas/deploy-1" }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { DeployTaskDetailView } = await import("./DeployTaskDetailView");

let api: FakeApi;

const at = (time: string) => `2026-12-04T${time}.000Z`;

function step(id: string, state: DeployStepState, extra: Partial<DeployRunSnapshot["sessions"][number]["steps"][number]> = {}) {
  return deployStepFixture({ id, name: id, state, ...extra });
}

const session = (id: string, title: string, steps: ReturnType<typeof step>[]): DeploySession => ({ id, title, steps });

/** Uma execução em curso: as verificações passaram, o unit e o build rodam juntos, o resto está na fila. */
function runningRun(): DeployRunSnapshot {
  return deployRunFixture({
    sessions: [
      session("checks", "Verificações", [
        step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") }),
        step("typecheck", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:01:15") }),
      ]),
      session("unit-build", "Unit e build", [
        step("unit", "running", { startedAt: at("13:01:20") }),
        step("build", "running", { startedAt: at("13:01:20") }),
      ]),
      session("publish", "Publicação e deploy", [step("deploy", "pending"), step("apk-drive", "pending", { light: true })]),
    ],
  });
}

function failedRun(): DeployRunSnapshot {
  return deployRunFixture({
    status: "failed", finishedAt: at("13:09:00"), conclusion: "Os testes falharam: nada foi publicado nem implantado.",
    sessions: [
      session("checks", "Verificações", [step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") })]),
      session("unit-build", "Unit e build", [
        step("unit", "failed", { startedAt: at("13:01:20"), finishedAt: at("13:07:20"), note: "3 testes falharam" }),
        step("build", "stopped", { startedAt: at("13:01:20"), finishedAt: at("13:07:20") }),
      ]),
      session("publish", "Publicação e deploy", [step("deploy", "skipped"), step("apk-drive", "skipped", { light: true })]),
    ],
  });
}

function seed(snapshot: DeployRunSnapshot, task: Partial<TaskDto> = {}) {
  api = createFakeApi({ areas: [deployArea], seed: { deployRuns: [deployRunRow("deploy-1", snapshot)] } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return taskFixture({
    id: "deploy-1", actor: "agent", kind: "deploy", status: snapshot.status, name: "Deploy braid 04/12/2026 10:00:05",
    createdAt: at("13:00:05"), updatedAt: at("13:00:05"), startedAt: at("13:00:05"), ...task,
  });
}

function view(task: TaskDto, onChanged: () => Promise<void> = async () => {}) {
  return render(<DeployTaskDetailView userId="user-1" task={task} onChanged={onChanged} onPull={async () => {}} />);
}

const deployReads = () => api.calls.filter((call) => call.pathname === "/api/tasks/deploy-1/deploy").length;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(at("13:03:05")));
});
afterEach(() => vi.useRealTimers());

test("a execução em curso: topo sem situação, andamento com contagem e barra, informações, sessões e registro", async () => {
  view(seed(runningRun()));

  expect(await screen.findByRole("heading", { level: 1, name: "Deploy braid 04/12/2026 10:00:05" })).toBeInTheDocument();
  expect(screen.getByText("deploy")).toBeInTheDocument();
  expect(screen.getByText("Executando")).toBeInTheDocument();
  expect(screen.getByText("Merge pull request #248")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Mudar situação/ })).not.toBeInTheDocument();

  const progress = screen.getByRole("region", { name: "Andamento do deploy" });
  expect(within(progress).getByText("2 de 6 etapas")).toBeInTheDocument();
  expect(within(progress).getByText("3 min 00 s")).toBeInTheDocument();
  expect(within(progress).getByRole("progressbar", { name: "2 de 6 etapas" })).toHaveAttribute("aria-valuenow", "2");
  // A contagem é uma região de status educada; o cronômetro fica fora dela (não anuncia o relógio a cada segundo).
  const count = within(progress).getByRole("status");
  expect(count).toHaveTextContent("2 de 6 etapas");
  expect(count).not.toContainElement(within(progress).getByText("3 min 00 s"));
  expect(within(progress).getByText("Começou às 10:00")).toBeInTheDocument();

  const info = screen.getByRole("region", { name: "Informações" });
  expect(within(info).getByText("09a2a336f")).toBeInTheDocument();
  expect(within(info).getByText("automático, a cada 2 minutos")).toBeInTheDocument();
  expect(within(info).getByText("braid-deploy")).toBeInTheDocument();
  expect(within(info).getByText("não")).toBeInTheDocument();

  expect(screen.getByRole("heading", { name: "Sessões" })).toBeInTheDocument();
  expect(screen.getByText("1/3")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Registro" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Falha" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

test("a sessão que roda vem aberta, com as etapas que rodam juntas, e a primeira que roda vem escolhida", async () => {
  view(seed(runningRun()));

  const running = await screen.findByRole("button", { name: /Unit e build/ });
  expect(running).toHaveAttribute("aria-expanded", "true");
  expect(running).toHaveTextContent("executando · 0/2 etapas");
  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveTextContent("feito · 2/2 etapas");
  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: /Publicação e deploy/ })).toHaveAttribute("aria-expanded", "false");

  const steps = screen.getByRole("list", { name: "Etapas de Unit e build" });
  const unit = within(steps).getByRole("button", { name: /unit/ });
  const build = within(steps).getByRole("button", { name: /build/ });
  expect(unit).toHaveAttribute("aria-pressed", "true");
  expect(unit).toHaveTextContent("executando");
  expect(build).toHaveTextContent("executando");
  expect(build).toHaveAttribute("aria-pressed", "false");
});

test("a sessão que falhou vem aberta e a etapa que falhou vem escolhida, com a nota; as outras mostram a palavra do estado", async () => {
  view(seed(failedRun()));

  const failed = await screen.findByRole("button", { name: /Unit e build/ });
  expect(failed).toHaveAttribute("aria-expanded", "true");
  expect(failed).toHaveTextContent("falhou · 2/2 etapas");

  const steps = screen.getByRole("list", { name: "Etapas de Unit e build" });
  const unit = within(steps).getByRole("button", { name: /unit/ });
  expect(unit).toHaveAttribute("aria-pressed", "true");
  expect(unit).toHaveTextContent("falhou");
  expect(unit).toHaveTextContent("3 testes falharam");
  expect(unit).toHaveTextContent("6 min 00 s");
  expect(within(steps).getByRole("button", { name: /build/ })).toHaveTextContent("interrompida");
  expect(screen.getByText("Falhou")).toBeInTheDocument();
});

test("abre uma sessão por vez, e escolher outra etapa move o destaque", async () => {
  view(seed(runningRun()));
  await screen.findByRole("button", { name: /Unit e build/ });

  fireEvent.click(screen.getByRole("button", { name: /Verificações/ }));

  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /Unit e build/ })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("list", { name: "Etapas de Unit e build" })).not.toBeInTheDocument();

  const steps = screen.getByRole("list", { name: "Etapas de Verificações" });
  expect(within(steps).getByRole("button", { name: /typecheck/ })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(steps).getByRole("button", { name: /biome/ }));
  expect(within(steps).getByRole("button", { name: /biome/ })).toHaveAttribute("aria-pressed", "true");
  expect(within(steps).getByRole("button", { name: /typecheck/ })).toHaveAttribute("aria-pressed", "false");

  fireEvent.click(screen.getByRole("button", { name: /Verificações/ }));
  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveAttribute("aria-expanded", "false");
});

test("cada sessão e etapa anuncia nome, estado e duração", async () => {
  view(seed(runningRun()));

  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  expect(screen.getByRole("button", { name: "Verificações feito · 2/2 etapas 1 min 05 s" })).toBeInTheDocument();
  const steps = screen.getByRole("list", { name: "Etapas de Verificações" });
  expect(within(steps).getByRole("button", { name: "typecheck feito 1 min 05 s" })).toBeInTheDocument();
  expect(within(steps).getByRole("button", { name: "biome feito 30 s" })).toBeInTheDocument();
});

test("os sete estados da etapa aparecem com a palavra, e o aviso mostra a nota", async () => {
  const states: DeployStepState[] = ["pending", "running", "passed", "failed", "stopped", "warning", "skipped"];
  view(seed(deployRunFixture({
    status: "failed",
    sessions: [session("g", "Grupo", states.map((state) => step(state, state, state === "warning" ? { note: "APK não gerado", light: true } : {})))],
  })));

  const steps = await screen.findByRole("list", { name: "Etapas de Grupo" });
  for (const [state, word] of [["pending", "na fila"], ["running", "executando"], ["passed", "feito"], ["failed", "falhou"], ["stopped", "interrompida"], ["warning", "aviso"], ["skipped", "pulada"]]) {
    expect(within(steps).getByRole("button", { name: new RegExp(`^${state}\\b`) })).toHaveTextContent(word as string);
  }
  expect(within(steps).getByRole("button", { name: /^warning/ })).toHaveTextContent("APK não gerado");
});

test("o deploy que falhou tem a seção Falha com a conclusão do pipeline, a etapa e o aviso do timer, e diz que nada foi implantado", async () => {
  view(seed(failedRun()));

  const failure = await screen.findByRole("region", { name: "Falha" });
  expect(within(failure).getByText("Os testes falharam: nada foi publicado nem implantado.")).toBeInTheDocument();
  expect(within(failure).getByText("unit")).toBeInTheDocument();
  expect(within(failure).getByText("O commit ficou marcado como falho: o timer não repete até a main mudar.")).toBeInTheDocument();
  expect(screen.getByText("Começou às 10:00 e parou às 10:09. Nada foi implantado.")).toBeInTheDocument();
});

test("o deploy concluído não tem Falha e nenhuma sessão vem aberta", async () => {
  view(seed(deployRunFixture({
    status: "completed", finishedAt: at("13:09:00"), conclusion: "Deploy concluído.",
    sessions: [session("checks", "Verificações", [step("biome", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") })])],
  })));

  expect(await screen.findByText("Concluído")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Falha" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveAttribute("aria-expanded", "false");
});

test("acompanha a execução sem recarregar e para de reler quando ela termina", async () => {
  const onChanged = vi.fn(async () => {});
  view(seed(runningRun()), onChanged);
  await screen.findByRole("progressbar", { name: "2 de 6 etapas" });
  expect(deployReads()).toBe(1);

  advanceDeployRun(api, "deploy-1", {
    sessions: [
      session("checks", "Verificações", [step("biome", "passed"), step("typecheck", "passed")]),
      session("unit-build", "Unit e build", [step("unit", "passed"), step("build", "passed")]),
      session("publish", "Publicação e deploy", [step("deploy", "running", { startedAt: at("13:05:00") }), step("apk-drive", "pending", { light: true })]),
    ],
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

  expect(await screen.findByRole("progressbar", { name: "4 de 6 etapas" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Publicação e deploy/ })).toHaveAttribute("aria-expanded", "true");
  expect(deployReads()).toBe(2);
  expect(onChanged).toHaveBeenCalledTimes(1);

  advanceDeployRun(api, "deploy-1", { status: "completed", finishedAt: at("13:09:00"), conclusion: "Deploy concluído." });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(await screen.findByText("Concluído")).toBeInTheDocument();
  expect(deployReads()).toBe(3);

  await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
  expect(deployReads()).toBe(3);
});

test("a sessão que o pipeline abre depois não tira a que a pessoa escolheu", async () => {
  view(seed(runningRun()));
  fireEvent.click(await screen.findByRole("button", { name: /Verificações/ }));

  advanceDeployRun(api, "deploy-1", {
    sessions: [
      session("checks", "Verificações", [step("biome", "passed"), step("typecheck", "passed")]),
      session("unit-build", "Unit e build", [step("unit", "passed"), step("build", "passed")]),
      session("publish", "Publicação e deploy", [step("deploy", "running", { startedAt: at("13:05:00") })]),
    ],
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });

  await waitFor(() => expect(screen.getByRole("progressbar", { name: "4 de 5 etapas" })).toBeInTheDocument());
  expect(screen.getByRole("button", { name: /Verificações/ })).toHaveAttribute("aria-expanded", "true");
});

test("uma execução que não se acha (403 ou 404) diz que não há execução; erro de rede diz que não carregou", async () => {
  const task = seed(runningRun());
  api.failNext("GET", "/api/tasks/deploy-1/deploy", 404);
  const first = view(task);
  expect(await screen.findByText("Execução de deploy não encontrada.")).toBeInTheDocument();
  first.unmount();

  api.failNext("GET", "/api/tasks/deploy-1/deploy", 403);
  const second = view(task);
  expect(await screen.findByText("Execução de deploy não encontrada.")).toBeInTheDocument();
  second.unmount();

  api.failNext("GET", "/api/tasks/deploy-1/deploy", 500);
  view(task);
  expect(await screen.findByText("Não foi possível carregar a execução de deploy. Tente novamente.")).toBeInTheDocument();
});

test("enquanto carrega, diz que carrega", async () => {
  view(seed(runningRun()));
  expect(screen.getByText("Carregando execução de deploy…")).toBeInTheDocument();
  await screen.findByRole("progressbar", { name: "2 de 6 etapas" });
});

test("a linha da sessão diz as etapas feitas sobre o total, e o total de uma etapa só fica no singular", async () => {
  view(seed(deployRunFixture({
    sessions: [
      session("a", "Uma só", [step("x", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") })]),
      session("b", "Duas", [step("y", "passed", { startedAt: at("13:00:10"), finishedAt: at("13:00:40") }), step("z", "pending")]),
    ],
  })));

  expect(await screen.findByRole("button", { name: /Uma só/ })).toHaveTextContent("feito · 1/1 etapa");
  expect(screen.getByRole("button", { name: /Duas/ })).toHaveTextContent("na fila · 1/2 etapas");
});
