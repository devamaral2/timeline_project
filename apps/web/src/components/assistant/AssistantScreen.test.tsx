import { continuationTurnId, type ExternalWriteRequestDto, sensitiveDataText } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startThread, resetThread } from "@/lib/assistant/thread-store";
import { resetRunSituations } from "@/lib/agent-runs/run-situation";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, runUpdate } from "@/test/fake-api/agent-runs";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { EXTERNAL_WRITES, externalWriteFixture, externalWritesArea } from "@/test/fake-api/external-writes";
import { projectsArea } from "@/test/fake-api/projects";
import { requestFixture, requestsArea } from "@/test/fake-api/requests";
import { threadFixture } from "@/test/fake-api/threads";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { FakeStream } from "@/test/fake-stream";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { AssistantScreen } = await import("./AssistantScreen");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");

function install(seed: Parameters<typeof createFakeApi>[0]["seed"] = {}) {
  api = createFakeApi({ areas: [agentRunsArea, projectsArea, tasksArea, artifactsArea, externalWritesArea(), requestsArea()], seed: { projects: [home], ...seed } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const finishedTurn = (id: string, prompt: string, answer: string) => ({
  run: agentRunFixture({ id, status: "succeeded", prompt, createdAt: "2026-12-11T12:00:00.000Z" }),
  updates: [
    runUpdate(id, 1, "message", { role: "user", text: prompt }),
    runUpdate(id, 2, "message", { role: "assistant", text: answer }),
    runUpdate(id, 3, "run.finished", { status: "succeeded", error: null }),
  ],
});

beforeEach(() => {
  net.authedFetch.mockReset();
  resetThread();
  resetRunSituations();
  FakeStream.install();
});
afterEach(() => FakeStream.uninstall());

test("conversa vazia explica, e o histórico leva às execuções com o número das que esperam revisão", async () => {
  // A contagem é de threads aguardando revisão: a finalizada (r3) e a segunda execução da mesma thread (r2b) não somam.
  install({
    "agent-runs": [agentRunFixture({ id: "r1", status: "succeeded" }), agentRunFixture({ id: "r2", status: "failed" }), agentRunFixture({ id: "r2b", threadId: "thread-r2", status: "succeeded" }), agentRunFixture({ id: "r3", status: "succeeded" })],
    "agent-threads": [threadFixture({ id: "thread-r1", situation: "awaiting_review" }), threadFixture({ id: "thread-r2", situation: "awaiting_review" }), threadFixture({ id: "thread-r3", situation: "finished" })],
  });
  render(<AssistantScreen userId="user-1" />);

  expect(screen.getByRole("heading", { name: "Do que você precisa?" })).toBeInTheDocument();
  const history = await screen.findByRole("link", { name: "Histórico de execuções (2 para revisão)" });
  expect(history).toHaveAttribute("href", "/user-1/execucoes");
});

test("enviar abre uma execucao, a resposta chega ao vivo pelo stream e a conversa fica de pe depois de recarregar", async () => {
  install();
  const first = render(<AssistantScreen userId="user-1" />);

  const input = screen.getByRole("textbox", { name: "Mensagem para o assistente" });
  expect(screen.getByRole("button", { name: "Enviar" })).toBeDisabled();
  fireEvent.change(input, { target: { value: "  organize a semana  " } });
  await screen.findByRole("option", { name: "Casa" });
  fireEvent.change(screen.getByRole("combobox", { name: "Projeto da execução" }), { target: { value: "p-casa" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

  await waitFor(() => expect(FakeStream.last).toBeDefined());
  expect(api.calls.filter((call) => call.method === "POST").map((call) => call.body)).toEqual([{ prompt: "organize a semana", projectId: "p-casa" }]);
  const turn = await screen.findByRole("region", { name: "Turno 1" });
  expect(within(turn).getByText("organize a semana")).toBeInTheDocument();
  expect(input).toHaveValue("");
  // Com o turno aberto o botao vira "Parar": o turno informa o status depois de desenhado (`onInfo`), numa renderizacao a parte.
  expect(await screen.findByRole("button", { name: "Parar" })).toBeInTheDocument();

  act(() => FakeStream.last?.open());
  act(() => {
    FakeStream.last?.push({ seq: 2, type: "text", data: { delta: "Estou " } });
    FakeStream.last?.push({ seq: 3, type: "text", data: { delta: "olhando a agenda." } });
  });
  expect(within(turn).getByText("Estou olhando a agenda.")).toHaveAttribute("data-draft");

  api.store.table("agent-runs").set("run-1", agentRunFixture({ id: "run-1", status: "succeeded", prompt: "organize a semana", projectId: "p-casa" }));
  act(() => {
    FakeStream.last?.push({ seq: 4, type: "message", data: { role: "assistant", text: "Estou olhando a agenda. Pronto." } });
    FakeStream.last?.push({ seq: 5, type: "run.finished", data: { status: "succeeded", error: null } });
  });
  await waitFor(() => expect(screen.getByRole("button", { name: "Enviar" })).toBeInTheDocument());
  expect(within(turn).getByText("Estou olhando a agenda. Pronto.")).not.toHaveAttribute("data-draft");
  expect(within(turn).getByRole("link", { name: "Ver execução completa" })).toHaveAttribute("href", "/user-1/execucoes/run-1");

  // O log guardado pelo servidor e o que o stream entregou: e dele que a pagina recarregada reconstroi o turno.
  for (const row of [
    runUpdate("run-1", 2, "message", { role: "assistant", text: "Estou olhando a agenda. Pronto." }),
    runUpdate("run-1", 3, "run.finished", { status: "succeeded", error: null }),
  ]) api.store.table("agent-run-updates").set(row.id, row);

  // Recarregar: a conversa volta do navegador e cada turno reconstroi o texto pelo log.
  first.unmount();
  FakeStream.install();
  render(<AssistantScreen userId="user-1" />);
  const again = await screen.findByRole("region", { name: "Turno 1" });
  await waitFor(() => expect(within(again).getByText("Estou olhando a agenda. Pronto.")).toBeInTheDocument());
});

test("dois turnos, o que o turno produziu vira link, e a aba Processo traz as ferramentas de cada turno", async () => {
  const a = finishedTurn("t-a", "crie o treino", "Criei o treino.");
  const b = finishedTurn("t-b", "e uma nota", "Criei a nota.");
  install({
    "agent-runs": [a.run, b.run],
    "agent-run-updates": [...a.updates, runUpdate("t-a", 4, "tool.started", { toolCallId: "c1", name: "create_task" }), ...b.updates],
    tasks: [taskFixture({ id: "task-1", name: "Treino A", createdByRunId: "t-a" })],
    artifacts: [artifactFixture({ id: "art-1", name: "Nota da semana", createdByRunId: "t-b" })],
  });
  startThread(["t-a", "t-b"]);
  render(<AssistantScreen userId="user-1" />);

  const first = await screen.findByRole("region", { name: "Turno 1" });
  await waitFor(() => expect(within(first).getByText("Criei o treino.")).toBeInTheDocument());
  const producedTask = within(first).getByRole("link", { name: /Treino A/ });
  expect(producedTask).toHaveAttribute("href", "/user-1/tarefas/task-1");
  const producedMark = within(producedTask).getByRole("img", { name: "Padrão" });
  expect(producedMark).toHaveAttribute("data-actor", "human");
  expect(producedMark).toHaveAttribute("data-kind", "common");
  expect(within(screen.getByRole("region", { name: "Turno 2" })).getByRole("link", { name: /Nota da semana/ })).toHaveAttribute("href", "/user-1/notas/art-1");

  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  expect(await screen.findByRole("region", { name: "Processo do turno 1" })).toBeInTheDocument();
  await waitFor(() => expect(within(screen.getByRole("region", { name: "Processo do turno 1" })).getByText("create_task")).toBeInTheDocument());
});

test("parar cancela o ultimo turno aberto e mostra que o pedido foi feito", async () => {
  install({ "agent-runs": [agentRunFixture({ id: "t-a", status: "running", prompt: "algo longo" })], "agent-run-updates": [runUpdate("t-a", 1, "message", { role: "user", text: "algo longo" })] });
  startThread(["t-a"]);
  render(<AssistantScreen userId="user-1" />);

  fireEvent.click(await screen.findByRole("button", { name: "Parar" }));
  expect(await screen.findByText(/Cancelamento pedido\. O agente para em até 2 s\./)).toBeInTheDocument();
  expect(api.calls.filter((call) => call.method === "POST").map((call) => call.pathname)).toEqual(["/api/agent-runs/t-a/cancel"]);
});

test("os icones embaixo da ultima resposta marcam a execucao como revisada ou guardada e desmarcam ao repetir", async () => {
  const a = finishedTurn("t-a", "oi", "Olá.");
  install({ "agent-runs": [a.run], "agent-run-updates": a.updates, "agent-threads": [threadFixture({ id: "thread-t-a", situation: "awaiting_review" })] });
  startThread(["t-a"]);
  render(<AssistantScreen userId="user-1" />);

  const reviewed = await screen.findByRole("button", { name: "Marcar como revisada" });
  expect(reviewed).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(reviewed);
  expect(reviewed).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Conversa marcada como “Revisada”")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Guardar para depois" }));
  expect(screen.getByRole("button", { name: "Guardar para depois" })).toHaveAttribute("aria-pressed", "true");
  expect(reviewed).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: "Guardar para depois" }));
  expect(screen.getByRole("button", { name: "Guardar para depois" })).toHaveAttribute("aria-pressed", "false");
});

test("marcar a ultima resposta grava a situacao no servidor, e a recusa desmarca e avisa", async () => {
  const a = finishedTurn("t-a", "oi", "Olá.");
  install({ "agent-runs": [a.run], "agent-run-updates": a.updates, "agent-threads": [threadFixture({ id: "thread-t-a", situation: "awaiting_review" })] });
  startThread(["t-a"]);
  render(<AssistantScreen userId="user-1" />);

  const reviewed = await screen.findByRole("button", { name: "Marcar como revisada" });
  fireEvent.click(reviewed);
  await waitFor(() => expect(api.calls.filter((call) => call.method === "PUT").map((call) => [call.pathname, call.body])).toEqual([["/api/agent-runs/t-a/situation", { situation: "reviewed" }]]));
  await waitFor(() => expect(reviewed).toHaveAttribute("aria-pressed", "true"));

  api.failNext("PUT", "/api/agent-runs/t-a/situation", 500);
  fireEvent.click(screen.getByRole("button", { name: "Guardar para depois" }));
  expect(await screen.findByText("Não foi possível guardar a condição. Tente de novo.")).toBeInTheDocument();
  expect(reviewed).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Guardar para depois" })).toHaveAttribute("aria-pressed", "false");
});

test("nova conversa limpa os turnos; falha do servico e turno que sumiu viram aviso, sem derrubar a tela", async () => {
  const a = finishedTurn("t-a", "oi", "Olá.");
  install({ "agent-runs": [a.run], "agent-run-updates": a.updates });
  startThread(["t-a", "sumiu"]);
  render(<AssistantScreen userId="user-1" />);

  await screen.findByRole("region", { name: "Turno 1" });
  // O turno que o servidor nao conhece mais sai da conversa.
  await waitFor(() => expect(screen.queryByRole("region", { name: "Turno 2" })).toBeNull());

  api.failNext("POST", "/api/agent-runs", 503);
  fireEvent.change(screen.getByRole("textbox", { name: "Mensagem para o assistente" }), { target: { value: "outra" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("O serviço de agentes está fora do ar");
  // A repeticao do envio usa a mesma chave.
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  await waitFor(() => {
    const keys = api.calls.filter((call) => call.method === "POST").map((call) => call.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: /Turno/ })).toBeNull());
  expect(screen.getByRole("heading", { name: "Do que você precisa?" })).toBeInTheDocument();
});

test("um pedido recusado por dado sensível deixa o texto no campo e diz o tipo do dado", async () => {
  install();
  api.failNext("POST", "/api/agent-runs", 400, "sensitive_data", sensitiveDataText("password"));
  render(<AssistantScreen userId="user-1" />);
  const input = screen.getByRole("textbox", { name: "Mensagem para o assistente" });
  fireEvent.change(input, { target: { value: "a senha é abacaxi123" } });
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

  expect(await screen.findByText(sensitiveDataText("password"))).toBeInTheDocument();
  expect(input).toHaveValue("a senha é abacaxi123");
});

// O turno de chat trazido por "Continuar no chat" é o que pode ter pedido de aprovação (ADR 0095).
test("o pedido de aprovação do turno aparece na conversa, e decidido a resposta que a continua entra sozinha", async () => {
  const CHAT = "01JCHAT0000000000000000001";
  const asking = agentRunFixture({ id: "run-1", kind: "chat-turn", status: "awaiting_user", prompt: "faça o merge", conversationId: CHAT });
  const chat = (turns: object[]) => requestFixture({ id: CHAT, kind: "chat", title: "Merge", turns: turns as never });
  const turn = (id: string, runId: string, extra: object = {}) => ({
    id, runId, route: "steps", status: "completed", text: "faça o merge", createdAt: "2026-12-11T12:00:00.000Z", steps: [], entities: [], ...extra,
  });
  install({
    "agent-runs": [asking],
    "agent-run-updates": [runUpdate("run-1", 1, "message", { role: "user", text: "faça o merge" }), runUpdate("run-1", 2, "message", { role: "assistant", text: "Preciso do seu sim." })],
    requests: [chat([turn("t1", "run-1")])],
    [EXTERNAL_WRITES]: [externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app" })],
  });
  startThread(["run-1"]);
  render(<AssistantScreen userId="user-1" />);

  const card = await screen.findByRole("article", { name: "Fazer o merge em ana/app" });
  fireEvent.click(within(card).getByRole("button", { name: "Aprovar" }));
  await screen.findByText("Aprovado. Executando…");

  // O worker executa e abre o turno da continuação: o texto dele é do produto, e não aparece como fala da pessoa.
  const continuation = "Continuação automática depois da decisão nos pedidos de aprovação.";
  api.store.table("agent-runs").set("run-2", agentRunFixture({ id: "run-2", kind: "chat-turn", status: "succeeded", prompt: continuation, conversationId: CHAT }));
  for (const row of [
    runUpdate("run-2", 1, "message", { role: "assistant", text: "Merge feito." }),
    runUpdate("run-2", 2, "run.finished", { status: "succeeded", error: null }),
  ]) api.store.table("agent-run-updates").set(row.id, row);
  api.store.table("requests").set(CHAT, chat([turn("t1", "run-1"), turn(continuationTurnId("run-1"), "run-2", { continuation: true, text: continuation, message: "Merge feito." })]));
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app", status: "done" }));

  const next = await screen.findByRole("region", { name: "Turno 2" }, { timeout: 8000 });
  expect(await within(next).findByText("Merge feito.")).toBeInTheDocument();
  expect(screen.queryByText(continuation)).toBeNull();
}, 20_000);

test("aprovado o pedido e aberta a aba Processo enquanto executa, o desfecho aparece nela e a conversa continua", async () => {
  const CHAT = "01JCHAT0000000000000000001";
  const merge = { toolCallId: "c1", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "ana/app", number: 7 } };
  const asking = agentRunFixture({ id: "run-1", kind: "chat-turn", status: "succeeded", prompt: "faça o merge", conversationId: CHAT });
  const chat = (turns: object[]) => requestFixture({ id: CHAT, kind: "chat", title: "Merge", turns: turns as never });
  const turn = (id: string, runId: string, extra: object = {}) => ({
    id, runId, route: "steps", status: "completed", text: "faça o merge", createdAt: "2026-12-11T12:00:00.000Z", steps: [], entities: [], ...extra,
  });
  install({
    "agent-runs": [asking],
    "agent-run-updates": [
      runUpdate("run-1", 1, "message", { role: "user", text: "faça o merge" }),
      runUpdate("run-1", 2, "external.write", { ...merge, outcome: "held" }),
      runUpdate("run-1", 3, "run.finished", { status: "succeeded", error: null }),
    ],
    requests: [chat([turn("t1", "run-1")])],
    [EXTERNAL_WRITES]: [externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app" })],
  });
  startThread(["run-1"]);
  render(<AssistantScreen userId="user-1" />);

  const card = await screen.findByRole("article", { name: "Fazer o merge em ana/app" });
  fireEvent.click(within(card).getByRole("button", { name: "Aprovar" }));
  await screen.findByText("Aprovado. Executando…");
  fireEvent.click(screen.getByRole("tab", { name: /Processo/ }));
  await screen.findByText("Retida, não foi enviada");

  const continuation = "Continuação automática depois da decisão nos pedidos de aprovação.";
  api.store.table("agent-runs").set("run-2", agentRunFixture({ id: "run-2", kind: "chat-turn", status: "succeeded", prompt: continuation, conversationId: CHAT }));
  for (const row of [
    runUpdate("run-1", 4, "external.write", { ...merge, outcome: "done", authorizedBy: "approval" }),
    runUpdate("run-2", 1, "message", { role: "assistant", text: "Merge feito." }),
    runUpdate("run-2", 2, "run.finished", { status: "succeeded", error: null }),
  ]) api.store.table("agent-run-updates").set(row.id, row);
  api.store.table("requests").set(CHAT, chat([turn("t1", "run-1"), turn(continuationTurnId("run-1"), "run-2", { continuation: true, text: continuation, message: "Merge feito." })]));
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app", status: "done" }));

  expect(await screen.findByText("Feita · Saiu com a sua aprovação", {}, { timeout: 8000 })).toBeInTheDocument();
  expect(await screen.findByRole("region", { name: "Processo do turno 2" }, { timeout: 8000 })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Conversa" }));
  expect(await within(screen.getByRole("region", { name: "Turno 2" })).findByText("Merge feito.")).toBeInTheDocument();
}, 20_000);
