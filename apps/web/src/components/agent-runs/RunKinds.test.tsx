import type { DeployRunSnapshot } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, runUpdate } from "@/test/fake-api/agent-runs";
import { agentRunDeployArea, deployLogRow, deployRunFixture, deployRunRow, deployStepFixture } from "@/test/fake-api/deploy";
import { projectsArea } from "@/test/fake-api/projects";
import { FakeStream } from "@/test/fake-stream";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }) }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AgentRunDetailScreen } = await import("./AgentRunDetailScreen");

let api: FakeApi;
const at = (time: string) => `2026-12-04T${time}.000Z`;

function install(seed: Parameters<typeof createFakeApi>[0]["seed"]) {
  api = createFakeApi({ areas: [agentRunsArea, agentRunDeployArea, projectsArea], seed });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const failedDeploy = (): DeployRunSnapshot => deployRunFixture({
  status: "failed", finishedAt: at("13:09:00"), conclusion: "Os testes falharam: nada foi publicado.",
  sessions: [
    { id: "checks", title: "Verificações", steps: [deployStepFixture({ id: "biome", name: "biome", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:00:40") })] },
    { id: "unit-build", title: "Unit e build", steps: [deployStepFixture({ id: "unit", name: "unit", state: "failed", startedAt: at("13:01:20"), finishedAt: at("13:07:20"), note: "3 testes falharam", logBytes: 12 })] },
  ],
});

beforeEach(() => {
  net.authedFetch.mockReset();
  FakeStream.install();
});
afterEach(() => FakeStream.uninstall());

test("o deploy relatado pelo pipeline aparece na execucao do tipo deploy, com as sessoes e o log da etapa que falhou", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "dep-1", kind: "deploy", status: "failed", prompt: "Deploy braid 04/12/2026 13:00:05", error: "unit falhou" })],
    "agent-run-updates": [runUpdate("dep-1", 1, "run.finished", { status: "failed", error: "unit falhou" })],
    deployRuns: [deployRunRow("dep-1", failedDeploy())],
    deployLogs: [deployLogRow("dep-1", "unit", ["FAIL src/a.test.ts\n"])],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="dep-1" />);

  expect(await screen.findByText("Os testes falharam: nada foi publicado.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Deploy braid 04/12/2026 13:00:05");
  // A sessao que falhou vem aberta, com o log da etapa lido pela rota da execucao.
  const log = await screen.findByRole("region", { name: "Log de unit" });
  await waitFor(() => expect(within(log).getByText(/FAIL src\/a.test.ts/)).toBeInTheDocument());
  expect(api.calls.map((call) => call.pathname)).toContain("/api/agent-runs/dep-1/deploy/steps/unit/log");
  expect(api.calls.map((call) => call.pathname)).not.toContain("/api/tasks/dep-1/deploy");
});

test("o deploy que o backend ainda nao serve avisa, sem derrubar o resto da execucao", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "dep-2", kind: "deploy", status: "succeeded", prompt: "Deploy" })],
    "agent-run-updates": [runUpdate("dep-2", 1, "run.finished", { status: "succeeded", error: null })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="dep-2" />);
  expect(await screen.findByText("Execução de deploy não encontrada.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Deploy");
});

test("a execucao de uma tarefa agendada leva a tarefa e a lista das agendadas", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "cron-1", kind: "scheduled-run", status: "succeeded", prompt: "Resumo semanal", meta: { scheduledTaskId: "agendada-9", attempt: 2 } })],
    "agent-run-updates": [runUpdate("cron-1", 1, "run.finished", { status: "succeeded", error: null })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="cron-1" />);
  expect(await screen.findByRole("link", { name: "Ver a tarefa agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/agendada-9");
  expect(screen.getByRole("link", { name: "Agendadas" })).toHaveAttribute("href", "/user-1/execucoes/agendadas");
  expect(screen.getByText("Agendada")).toBeInTheDocument();
});

test("a transcricao na fila diz que espera o transcritor, e o estado e o da fase, nao so da fila", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "tr-1", kind: "transcription", status: "queued", prompt: "Transcrever palestra", phase: "awaiting_transcription", meta: { url: "https://youtu.be/dQw4w9WgXcQ" } })],
    "agent-run-updates": [runUpdate("tr-1", 1, "run.queued", { kind: "transcription" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="tr-1" />);
  expect(await screen.findByText(/Esperando o transcritor da máquina de casa/)).toBeInTheDocument();
  expect(screen.getAllByText("Esperando o transcritor").length).toBeGreaterThan(0);
  expect(screen.getByRole("link", { name: "https://youtu.be/dQw4w9WgXcQ" })).toHaveAttribute("href", "https://youtu.be/dQw4w9WgXcQ");
  expect(screen.getByRole("button", { name: "Cancelar execução" })).toBeInTheDocument();
});

test("conteudo salvo e chat local sao registros: sem situacao, sem continuar no chat, cada um com a sua nota", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "sv-1", kind: "save-content", status: "succeeded", prompt: "Artigo guardado" }),
      agentRunFixture({ id: "lc-1", kind: "local-chat-turn", status: "running", prompt: "o que mudou?", phase: "waiting" }),
    ],
    "agent-run-updates": [runUpdate("sv-1", 1, "run.finished", { status: "succeeded", error: null }), runUpdate("lc-1", 1, "message", { role: "user", text: "o que mudou?" })],
  });
  const first = render(<AgentRunDetailScreen userId="user-1" runId="sv-1" />);
  expect(await screen.findByText(/convertida em markdown/)).toBeInTheDocument();
  expect(screen.getByText("Registro automático")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Continuar no chat" })).toBeNull();
  first.unmount();

  render(<AgentRunDetailScreen userId="user-1" runId="lc-1" />);
  expect(await screen.findByText(/Claude Code do seu computador/)).toBeInTheDocument();
  expect(screen.getByText(/Situação do turno: waiting/)).toBeInTheDocument();
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  expect(screen.queryByRole("menuitem", { name: "Continuar no chat" })).toBeNull();
});

test("um tipo que a web nao conhece abre sem corpo proprio, com o nome do tipo", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "x-1", kind: "tipo-novo", status: "succeeded", prompt: "algo" })],
    "agent-run-updates": [runUpdate("x-1", 1, "run.finished", { status: "succeeded", error: null })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="x-1" />);
  expect(await screen.findByText("tipo-novo")).toBeInTheDocument();
});
