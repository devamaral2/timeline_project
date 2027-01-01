import { promptInjectionMessage, promptInjectionText } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, FAKE_CANCEL_LATENCY_MS, runUpdate } from "@/test/fake-api/agent-runs";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { EXTERNAL_WRITES, externalWriteFixture, externalWritesArea } from "@/test/fake-api/external-writes";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture } from "@/test/fake-api/threads";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { FakeStream } from "@/test/fake-stream";
import { projectFixture } from "@/test/project-fixture";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AgentRunDetailScreen } = await import("./AgentRunDetailScreen");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");

function install(seed: Parameters<typeof createFakeApi>[0]["seed"]) {
  api = createFakeApi({ areas: [agentRunsArea, projectsArea, tasksArea, artifactsArea, externalWritesArea()], seed: { projects: [home], ...seed } });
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
  router.push.mockReset();
  FakeStream.install();
});
afterEach(() => FakeStream.uninstall());

test("recarregar no meio reconstroi a conversa e o texto em andamento e segue o stream do cursor, sem repetir", async () => {
  install({ "agent-runs": [runningRun()], "agent-run-updates": log });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);

  await waitFor(() => expect(FakeStream.last).toBeDefined());
  expect(FakeStream.last?.url).toBe("/api/agent-runs/run-1/stream?after=4");
  expect(within(conversation()).getByText("organize a semana")).toBeInTheDocument();
  expect(within(conversation()).getByText("Vou olhar as tarefas")).toBeInTheDocument();

  act(() => FakeStream.last?.open());
  expect(screen.getByText("Ao vivo")).toBeInTheDocument();
  act(() => {
    FakeStream.last?.push({ seq: 4, type: "text", data: { delta: "Vou olhar as tarefas" } });
    FakeStream.last?.push({ seq: 5, type: "text", data: { delta: " e os artefatos." } });
    FakeStream.last?.push({ seq: 6, type: "tool.started", data: { toolCallId: "t1", name: "create_task", args: {} } });
  });
  expect(within(conversation()).getAllByText(/Vou olhar as tarefas/)).toHaveLength(1);
  expect(within(conversation()).getByText("Vou olhar as tarefas e os artefatos.")).toBeInTheDocument();
  // As ferramentas sao o processo: ficam na aba Processo, nao na conversa.
  expect(within(conversation()).queryByText("create_task")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  expect(within(screen.getByRole("list", { name: "Processo da execução" })).getByText("create_task")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Conversa" }));

  act(() => FakeStream.last?.push({ seq: 7, type: "message", data: { role: "assistant", text: "Vou olhar as tarefas e os artefatos." } }));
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
  await waitFor(() => expect(FakeStream.last).toBeDefined());
  expect(screen.getByRole("button", { name: "Cancelar execução" })).toBeInTheDocument();

  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "succeeded", projectId: "p-casa", finishedAt: "2026-12-11T12:00:09.000Z" }));
  act(() => FakeStream.last?.push({ seq: 5, type: "run.finished", data: { status: "succeeded", error: null } }));

  const taskLink = await screen.findByRole("link", { name: /Comprar pão/ });
  expect(taskLink).toHaveAttribute("href", "/user-1/tarefas/task-9");
  const taskMark = within(taskLink).getByRole("img", { name: "Padrão" });
  expect(taskMark).toHaveAttribute("data-actor", "human");
  expect(taskMark).toHaveAttribute("data-kind", "common");
  expect(screen.getByRole("link", { name: /Resumo da semana/ })).toHaveAttribute("href", "/user-1/notas/art-3");
  expect(screen.queryByRole("link", { name: /De outra execução/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancelar execução" })).toBeNull();
  expect(screen.getAllByText("Concluída").length).toBeGreaterThan(0);
  // O texto que vinha aos poucos nao fica pendurado depois do fim.
  expect(document.querySelector("[data-draft]")).toBeNull();
});

test("a execucao aguardando resposta mostra o nome longo nas fatos, nao se cancela, nao abre stream e aceita a decisao da thread", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-1", status: "awaiting_user", projectId: "p-casa", prompt: "organize a semana", conversationId: "t1", threadId: "t1" })],
    "agent-run-updates": log,
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);

  await screen.findByText("Aguardando resposta", { selector: "span" });
  expect(within(screen.getByLabelText("Fatos da execução")).getByText("Aguardando resposta do usuário")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancelar execução" })).toBeNull();
  expect(screen.queryByText("Ao vivo")).toBeNull();
  // O web avisa que conhece o status novo, e a execucao chega com ele; o log foi lido ate o fim e nao ha stream a abrir.
  expect(api.calls.find((call) => call.pathname === "/api/agent-runs/run-1")?.query).toEqual({ acceptStatus: "awaiting_user" });
  expect(FakeStream.last).toBeUndefined();
});

test("a execucao agendada que ja terminou mostra o cartao do pedido que ficou esperando", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-1", kind: "scheduled-run", status: "succeeded", finishedAt: "2026-12-11T12:00:09.000Z" })],
    [EXTERNAL_WRITES]: [externalWriteFixture({ id: "w1", runId: "run-1" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);

  expect(await screen.findByRole("button", { name: "Aprovar" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Recusar" })).toBeInTheDocument();
});

test("cancelar uma execucao que roda em outro processo mostra 'pedido' com a espera maxima, nao 'cancelada'", async () => {
  install({ "agent-runs": [runningRun()], "agent-run-updates": log });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);
  await waitFor(() => expect(FakeStream.last).toBeDefined());

  fireEvent.click(screen.getByRole("button", { name: "Cancelar execução" }));

  expect(await screen.findByText(`Cancelamento pedido. O agente para em até ${FAKE_CANCEL_LATENCY_MS / 1000} s.`)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancelamento pedido" })).toBeDisabled();
  expect(screen.queryByText("Execução cancelada.")).toBeNull();
  expect(api.calls.filter((call) => call.method === "POST").map((call) => call.pathname)).toEqual(["/api/agent-runs/run-1/cancel"]);

  // Quando o worker enxerga o pedido, o stream traz o fim e a tela vira "Cancelada".
  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "cancelled", projectId: "p-casa" }));
  act(() => FakeStream.last?.push({ seq: 5, type: "run.finished", data: { status: "cancelled", error: null } }));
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
  expect(FakeStream.instances).toEqual([]);
  unmount();

  render(<AgentRunDetailScreen userId="user-1" runId="nao-existe" />);
  expect(await screen.findByText("Execução não encontrada.")).toBeInTheDocument();
});

test.each([
  ["model_key_missing", "Falta a chave do provedor OpenRouter. Salve a chave em Configurações → Provedores."],
  ["model_key_refused", "O provedor OpenRouter recusou a sua chave. Salve outra em Configurações → Provedores."],
  ["model_no_credit", "A sua chave do provedor OpenRouter está sem crédito ou chegou ao limite de gasto. Aumente o limite no site do provedor ou escolha outro modelo."],
  ["model_no_room", "O pedido ocupou 33.131 dos 32.768 tokens de contexto do modelo Muse, e não sobrou espaço para a resposta."],
  ["model_retired", "O modelo antigo (OpenRouter) não está mais disponível. Escolha outro em Configurações → Agentes."],
] as const)("a execucao que falhou por %s mostra o texto proprio e o atalho para Configuracoes", async (code, text) => {
  const error = `${code}: ${text}`;
  install({
    "agent-runs": [agentRunFixture({ id: "run-2", status: "failed", error, finishedAt: "2026-12-11T12:00:09.000Z" })],
    "agent-run-updates": [runUpdate("run-2", 1, "run.queued", {}), runUpdate("run-2", 2, "run.finished", { status: "failed", error })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-2" />);

  expect(await screen.findByRole("alert")).toHaveTextContent(text);
  expect(screen.queryByText(new RegExp(code))).toBeNull();
  expect(screen.getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", code === "model_retired" ? "/user-1/agentes" : "/user-1/provedores");
});

test("o titulo vem da atualizacao `title`, o processo mostra passos, roteamento e uso, e o modelo entra nos fatos", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-3", status: "succeeded", prompt: "organize a semana", finishedAt: "2026-12-11T12:00:09.000Z", startedAt: "2026-12-11T12:00:00.000Z" })],
    "agent-run-updates": [
      runUpdate("run-3", 1, "title", { text: "Treino da semana" }),
      runUpdate("run-3", 2, "routing.decision", { destination: "write", confidence: 0.91, latencyMs: 320, model: "jev" }),
      runUpdate("run-3", 3, "step.started", { id: "s1", agent: "write", label: "Criando o treino" }),
      runUpdate("run-3", 4, "step.finished", { id: "s1", agent: "write", label: "Treino criado", status: "completed" }),
      runUpdate("run-3", 5, "usage", { provider: "openrouter", model: "m1", inputTokens: 3400, outputTokens: 680, costUsd: 0.01 }),
      runUpdate("run-3", 6, "answered.by", { provider: "openrouter", model: "m1", effort: "medium" }),
      runUpdate("run-3", 7, "message", { role: "assistant", text: "Pronto." }),
      runUpdate("run-3", 8, "run.finished", { status: "succeeded", error: null }),
    ],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-3" />);

  expect(await screen.findByRole("heading", { level: 1, name: "Treino da semana" })).toBeInTheDocument();
  expect(screen.getByText("· m1")).toBeInTheDocument();
  expect(screen.getByText(/durou 9 s/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  const process = screen.getByRole("list", { name: "Processo da execução" });
  expect(within(process).getByText("Destino: escrita · 91% de certeza · jev")).toBeInTheDocument();
  expect(within(process).getByText("Treino criado")).toBeInTheDocument();
  expect(within(process).getByText("Rodada 1")).toBeInTheDocument();
  expect(screen.getByText("3,4k entrada · 680 saída · US$ 0,0100")).toBeInTheDocument();
  expect(screen.getByText("Cache")).toBeInTheDocument();
});

test("o processo mostra \"Contexto resumido\" quando a execucao compactou, e a rodada seguinte avisa que o cache recomecou", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-4", status: "succeeded", prompt: "pesquise", finishedAt: "2026-12-11T12:00:09.000Z", startedAt: "2026-12-11T12:00:00.000Z" })],
    "agent-run-updates": [
      runUpdate("run-4", 1, "usage", { provider: "openrouter", model: "m1", round: 1, inputTokens: 120000, outputTokens: 100, costUsd: 0.3 }),
      runUpdate("run-4", 2, "compaction", { tokensBefore: 120000, tokensAfter: 24000, trigger: "auto" }),
      runUpdate("run-4", 3, "usage", { provider: "openrouter", model: "m1", purpose: "compaction", inputTokens: 5000, outputTokens: 700, costUsd: 0.02 }),
      runUpdate("run-4", 4, "usage", { provider: "openrouter", model: "m1", round: 2, inputTokens: 25000, outputTokens: 50, costUsd: 0.05, afterCompaction: true }),
      runUpdate("run-4", 5, "message", { role: "assistant", text: "Pronto." }),
      runUpdate("run-4", 6, "run.finished", { status: "succeeded", error: null }),
    ],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-4" />);

  await screen.findByRole("tab", { name: /Processo/ });
  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  const process = screen.getByRole("list", { name: "Processo da execução" });
  expect(within(process).getByText("Contexto resumido (120 mil → 24 mil tokens)")).toBeInTheDocument();
  expect(within(process).getByText("Automático (80% da janela)")).toBeInTheDocument();
  expect(within(process).getByText(/após compactação/)).toBeInTheDocument();
  // O resumo nao e rodada: as duas rodadas do agente seguem Rodada 1 e Rodada 2.
  expect(within(process).getByText("Rodada 1")).toBeInTheDocument();
  expect(within(process).getByText("Rodada 2")).toBeInTheDocument();
  expect(within(process).queryByText("Rodada 3")).not.toBeInTheDocument();
});

test("o processo mostra cada escrita externa uma vez, com a acao, o destino, o desfecho e o que a liberou", async () => {
  const merge = { toolCallId: "c2", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "dono/repo", number: 3 } };
  install({
    "agent-runs": [agentRunFixture({ id: "run-6", status: "succeeded", prompt: "faça o merge", finishedAt: "2026-12-11T12:00:09.000Z", startedAt: "2026-12-11T12:00:00.000Z" })],
    "agent-run-updates": [
      runUpdate("run-6", 1, "external.write", { ...merge, outcome: "held" }),
      runUpdate("run-6", 2, "run.finished", { status: "succeeded", error: null }),
      // A escrita aprovada sai depois que a execução que a pediu acabou.
      runUpdate("run-6", 3, "external.write", { ...merge, outcome: "sent", authorizedBy: "approval" }),
      runUpdate("run-6", 4, "external.write", { ...merge, outcome: "done", authorizedBy: "approval" }),
    ],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-6" />);

  fireEvent.click(await screen.findByRole("tab", { name: /Processo/ }));
  const process = screen.getByRole("list", { name: "Processo da execução" });
  expect(within(process).getAllByRole("listitem")).toHaveLength(1);
  expect(within(process).getByText("Fazer o merge de um pull request em dono/repo (#3)")).toBeInTheDocument();
  expect(within(process).getByText("Feita · Saiu com a sua aprovação")).toBeInTheDocument();
});

test("aprovado na tela, o processo mostra o desfecho sem recarregar", async () => {
  const merge = { toolCallId: "c2", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "dono/repo", number: 3 } };
  install({
    "agent-runs": [agentRunFixture({ id: "run-6", status: "succeeded", prompt: "faça o merge" })],
    "agent-run-updates": [
      runUpdate("run-6", 1, "external.write", { ...merge, outcome: "held" }),
      runUpdate("run-6", 2, "run.finished", { status: "succeeded", error: null }),
    ],
  });
  const pending = externalWriteFixture({ id: "w1", runId: "run-6", action: "Fazer o merge em dono/repo" });
  api.store.table(EXTERNAL_WRITES).set("w1", pending);
  render(<AgentRunDetailScreen userId="user-1" runId="run-6" />);

  fireEvent.click(await screen.findByRole("button", { name: "Aprovar" }));
  await screen.findByText("Aprovado. Executando…");
  // O worker executa e registra o desfecho no log da execução.
  const updates = api.store.table("agent-run-updates");
  for (const [seq, outcome] of [[3, "sent"], [4, "done"]] as const) {
    updates.set(`run-6:${seq}`, runUpdate("run-6", seq, "external.write", { ...merge, outcome, authorizedBy: "approval" }));
  }
  api.store.table(EXTERNAL_WRITES).set("w1", { ...pending, status: "done" });
  await waitFor(() => expect(screen.queryByText("Aprovado. Executando…")).toBeNull(), { timeout: 4000 });

  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  const process = screen.getByRole("list", { name: "Processo da execução" });
  expect(await within(process).findByText("Feita · Saiu com a sua aprovação")).toBeInTheDocument();
});

const finishedLog = (runId: string) => [runUpdate(runId, 1, "run.finished", { status: "succeeded", error: null })];
const situationChoice = () => screen.getByRole("button", { name: /Trocar a situação de/ });
const situationOfThread = (threadId: string) => (api.store.table("agent-threads").get(threadId) as { situation?: string | null } | undefined)?.situation;
const puts = () => api.calls.filter((call) => call.method === "PUT").map((call) => [call.pathname, call.body]);

test("trocar a situacao no detalhe da execucao muda a situacao da thread: Para revisar, Reservadas e Revisadas, cada uma com o glifo", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-4", status: "succeeded", prompt: "resumo" })],
    "agent-run-updates": finishedLog("run-4"),
    "agent-threads": [threadFixture({ id: "thread-run-4", situation: "awaiting_review" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-4" />);

  const choice = await screen.findByRole("button", { name: "Situação: Para revisar. Trocar a situação de “resumo”" });
  expect(choice).toHaveTextContent("Para revisar");
  fireEvent.click(choice);
  const options = within(screen.getByRole("listbox", { name: "Situação da execução" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["Para revisar", "Reservadas", "Revisadas"]);
  expect(options.map((option) => option.querySelector("svg")?.getAttribute("data-situation"))).toEqual(["to_review", "bookmarked", "reviewed"]);
  expect(options.map((option) => option.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);

  fireEvent.click(screen.getByRole("option", { name: "Reservadas" }));
  await waitFor(() => expect(situationOfThread("thread-run-4")).toBe("reserved"));
  expect(situationChoice()).toHaveTextContent("Reservadas");

  fireEvent.click(situationChoice());
  fireEvent.click(screen.getByRole("option", { name: "Para revisar" }));
  await waitFor(() => expect(situationOfThread("thread-run-4")).toBe("awaiting_review"));

  fireEvent.click(situationChoice());
  fireEvent.click(screen.getByRole("option", { name: "Revisadas" }));
  await waitFor(() => expect(situationOfThread("thread-run-4")).toBe("finished"));
  expect(situationChoice()).toHaveTextContent("Revisadas");
  expect(puts()).toEqual([
    ["/api/agent-runs/run-4/situation", { situation: "bookmarked" }],
    ["/api/agent-runs/run-4/situation", { situation: "to_review" }],
    ["/api/agent-runs/run-4/situation", { situation: "reviewed" }],
  ]);
});

test("a thread Finalizada aparece como Revisadas, e escolher Revisadas nela nao grava nada", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-4", status: "succeeded", prompt: "resumo" })],
    "agent-run-updates": finishedLog("run-4"),
    "agent-threads": [threadFixture({ id: "thread-run-4", situation: "finished" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-4" />);

  expect(await screen.findByRole("button", { name: "Situação: Revisadas. Trocar a situação de “resumo”" })).toHaveTextContent("Revisadas");
  fireEvent.click(situationChoice());
  expect(screen.getByRole("option", { name: "Revisadas" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("option", { name: "Revisadas" }));

  expect(screen.queryByRole("listbox")).toBeNull();
  expect(puts()).toEqual([]);
  expect(situationOfThread("thread-run-4")).toBe("finished");
});

test("a execucao aguardando resposta aceita a situacao e a grava na thread; a que anda, na fila ou rodando, nao tem seletor", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "run-wait", status: "awaiting_user", prompt: "qual treino?", conversationId: "t-wait", threadId: "t-wait" }),
      agentRunFixture({ id: "run-live", status: "running", prompt: "organize" }),
      agentRunFixture({ id: "run-fila", status: "queued", prompt: "organize" }),
    ],
    "agent-run-updates": [...log, runUpdate("run-live", 1, "run.queued", {}), runUpdate("run-fila", 1, "run.queued", {})],
  });
  const waiting = render(<AgentRunDetailScreen userId="user-1" runId="run-wait" />);
  await screen.findByText("Aguardando resposta", { selector: "span" });
  // A thread nasce em Aguardando revisao (ADR 0045): troca-se para Reservadas e volta.
  expect(situationChoice()).toHaveTextContent("Para revisar");
  fireEvent.click(situationChoice());
  fireEvent.click(screen.getByRole("option", { name: "Reservadas" }));
  await waitFor(() => expect(situationOfThread("t-wait")).toBe("reserved"));
  fireEvent.click(situationChoice());
  fireEvent.click(screen.getByRole("option", { name: "Para revisar" }));
  await waitFor(() => expect(situationOfThread("t-wait")).toBe("awaiting_review"));
  expect(situationChoice()).toHaveTextContent("Para revisar");
  waiting.unmount();

  for (const runId of ["run-live", "run-fila"]) {
    const open = render(<AgentRunDetailScreen userId="user-1" runId={runId} />);
    await screen.findByRole("button", { name: "Cancelar execução" });
    expect(screen.queryByRole("button", { name: /Trocar a situação de/ })).toBeNull();
    open.unmount();
  }
});

test("o registro automatico nao tem situacao", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-5", status: "succeeded", prompt: "pagina salva", kind: "save-content" })],
    "agent-run-updates": finishedLog("run-5"),
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-5" />);
  expect(await screen.findByText("Registro automático")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Trocar a situação de/ })).toBeNull();
});

test("se o servidor recusa a situacao, o seletor volta ao que era e avisa", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-4", status: "succeeded", prompt: "resumo" })],
    "agent-run-updates": finishedLog("run-4"),
    "agent-threads": [threadFixture({ id: "thread-run-4", situation: "awaiting_review" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-4" />);
  await screen.findByRole("button", { name: /Trocar a situação de “resumo”/ });
  api.failNext("PUT", "/api/agent-runs/run-4/situation", 500);
  fireEvent.click(situationChoice());
  fireEvent.click(screen.getByRole("option", { name: "Reservadas" }));

  expect(await screen.findByText("Não foi possível guardar a situação. Tente de novo.")).toBeInTheDocument();
  expect(situationChoice()).toHaveTextContent("Para revisar");
  expect(situationOfThread("thread-run-4")).toBe("awaiting_review");
});

test("falha oferece 'Tentar novamente', que abre uma execucao nova com o mesmo pedido e projeto", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-6", status: "failed", prompt: "tente isto", projectId: "p-casa", error: "sem modelo" })],
    "agent-run-updates": [runUpdate("run-6", 1, "run.finished", { status: "failed", error: "sem modelo" })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-6" />);
  fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
  await waitFor(() => expect(api.calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([{ prompt: "tente isto", projectId: "p-casa" }]));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/user-1/execucoes/run-1"));
});

test("a execução não leva à conversa: o caminho até ela é a thread, com ou sem conversa", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "run-chat", status: "succeeded", kind: "chat-turn", conversationId: "conv-1", prompt: "qual hotel?" }),
      agentRunFixture({ id: "run-save", status: "succeeded", kind: "save-content", conversationId: null, prompt: "pagina" }),
    ],
    "agent-run-updates": [runUpdate("run-chat", 1, "run.finished", { status: "succeeded", error: null })],
  });
  const chat = render(<AgentRunDetailScreen userId="user-1" runId="run-chat" />);

  expect(await screen.findByRole("link", { name: "Ver a thread" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Abrir a conversa" })).toBeNull();
  chat.unmount();

  render(<AgentRunDetailScreen userId="user-1" runId="run-save" />);
  await screen.findByRole("list", { name: "Conversa da execução" });
  expect(screen.queryByRole("link", { name: "Abrir a conversa" })).toBeNull();
});

test("a execucao leva a thread dela, que e quem guarda a decisao", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "run-9", threadId: "t-9", status: "succeeded", prompt: "resumo" })],
    "agent-run-updates": [runUpdate("run-9", 1, "run.finished", { status: "succeeded", error: null })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-9" />);

  expect(await screen.findByRole("link", { name: "Ver a thread" })).toHaveAttribute("href", "/user-1/execucoes/threads/t-9");
});

test("conteudo barrado por prompt injection: diz por que parou e de onde veio, com o endereco como texto", async () => {
  const origin = { source: "web" as const, tool: "web_fetch", address: "https://exemplo.test/pagina" };
  const error = promptInjectionMessage(origin);
  install({
    "agent-runs": [agentRunFixture({ id: "run-inj", status: "failed", error, finishedAt: "2026-12-11T12:00:09.000Z" })],
    "agent-run-updates": [runUpdate("run-inj", 1, "run.finished", { status: "failed", error })],
  });
  render(<AgentRunDetailScreen userId="user-1" runId="run-inj" />);

  expect(await screen.findByRole("alert")).toHaveTextContent(promptInjectionText(origin));
  expect(screen.queryByText(/prompt_injection/)).toBeNull();
  expect(screen.queryByRole("link", { name: /exemplo\.test/ })).toBeNull();
});

test("a execucao que usa o computador oferece o atalho para a tela enquanto roda", async () => {
  install({ "agent-runs": [runningRun()], "agent-run-updates": log });
  render(<AgentRunDetailScreen userId="user-1" runId="run-1" />);
  await waitFor(() => expect(FakeStream.last).toBeDefined());
  act(() => FakeStream.last?.open());
  expect(screen.queryByRole("link", { name: /ver a tela/ })).toBeNull();

  act(() => FakeStream.last?.push({ seq: 5, type: "tool.started", data: { toolCallId: "t1", name: "browser_navigate", args: { url: "https://example.com" } } }));
  expect(screen.getByRole("link", { name: /ver a tela/ })).toHaveAttribute("href", "/user-1/computador");

  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "succeeded", projectId: "p-casa" }));
  act(() => FakeStream.last?.push({ seq: 6, type: "run.finished", data: { status: "succeeded", error: null } }));
  await waitFor(() => expect(screen.queryByRole("link", { name: /ver a tela/ })).toBeNull());
});
