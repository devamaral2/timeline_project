import { promptInjectionMessage, promptInjectionText } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, runUpdate } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture, threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ThreadConversationScreen } = await import("./ThreadConversationScreen");

let api: FakeApi;
const scrolled = vi.fn();

function install(seed: Record<string, unknown[]>) {
  api = createFakeApi({ areas: [agentRunsArea, threadsArea, projectsArea], seed: { projects: [projectFixture("p-casa", "Casa")], ...seed } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

/** Uma rotina com duas execucoes: cada uma com o pedido e a resposta no log. */
function routineWithTwoRuns() {
  install({
    "agent-threads": [threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" })],
    "agent-runs": [
      agentRunFixture({ id: "r1", threadId: "routine-1", kind: "scheduled-run", status: "succeeded", prompt: "faça o backup", projectId: "p-casa", createdAt: "2026-12-10T09:00:00.000Z" }),
      agentRunFixture({ id: "r2", threadId: "routine-1", kind: "scheduled-run", status: "succeeded", prompt: "faça o backup", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
    ],
    "agent-run-updates": [
      runUpdate("r1", 1, "message", { role: "user", text: "faça o backup" }),
      runUpdate("r1", 2, "message", { role: "assistant", text: "Backup de segunda feito" }),
      runUpdate("r2", 1, "message", { role: "user", text: "faça o backup" }),
      runUpdate("r2", 2, "message", { role: "assistant", text: "Backup de terça feito" }),
    ],
  });
}

/** Uma rotina longa: `count` execucoes, `r1` a mais antiga. */
function longRoutine(count: number) {
  const ids = Array.from({ length: count }, (_, index) => `r${index + 1}`);
  install({
    "agent-threads": [threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" })],
    "agent-runs": ids.map((id, index) =>
      agentRunFixture({ id, threadId: "routine-1", kind: "scheduled-run", status: "succeeded", prompt: `pedido ${id}`, projectId: "p-casa", createdAt: `2026-12-${String(index + 1).padStart(2, "0")}T09:00:00.000Z` }),
    ),
    "agent-run-updates": ids.map((id) => runUpdate(id, 1, "message", { role: "assistant", text: `resposta ${id}` })),
  });
}

const blocks = () => within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem", { name: /^Execução #/ });

beforeEach(() => {
  net.authedFetch.mockReset();
  router.replace.mockReset();
  scrolled.mockReset();
  window.history.replaceState(null, "", "/");
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.id);
  };
});
afterEach(() => window.history.replaceState(null, "", "/"));

test("a rotina mostra a conversa de cada execucao em ordem, sem campo de resposta, e a linha de status diz o tipo e que e so leitura", async () => {
  routineWithTwoRuns();
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);

  await screen.findByRole("heading", { name: "Backup semanal" });
  await waitFor(() => expect(screen.getByText("Backup de terça feito")).toBeInTheDocument());

  const list = blocks();
  expect(list.map((block) => block.id)).toEqual(["exec-r1", "exec-r2"]);
  expect(within(list[0]).getByRole("heading", { name: /Execução #1/ })).toBeInTheDocument();
  expect(within(list[1]).getByRole("heading", { name: /Execução #2/ })).toBeInTheDocument();
  expect(within(list[0]).getByText("Backup de segunda feito")).toBeInTheDocument();
  expect(within(list[1]).getByText("Backup de terça feito")).toBeInTheDocument();
  expect(within(list[1]).getByText("Concluída")).toBeInTheDocument();
  expect(screen.getByText("Rotina · só leitura")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});

test("uma execucao aguardando resposta mostra o nome do status e nao relê o log: nada muda ate a pessoa responder", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install({
      "agent-threads": [threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" })],
      "agent-runs": [agentRunFixture({ id: "r1", threadId: "routine-1", kind: "scheduled-run", status: "awaiting_user", prompt: "faça o backup", projectId: "p-casa" })],
      "agent-run-updates": [runUpdate("r1", 1, "message", { role: "assistant", text: "Qual pasta?" })],
    });
    render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);
    await waitFor(() => expect(screen.getByText("Qual pasta?")).toBeInTheDocument());
    expect(within(blocks()[0]).getByText("Aguardando resposta")).toBeInTheDocument();

    const reads = () => api.calls.filter((call) => call.pathname === "/api/agent-runs/r1/updates").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("a ancora leva a segunda execucao: rola ate ela e a destaca", async () => {
  routineWithTwoRuns();
  window.history.replaceState(null, "", "#exec-r2");
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);

  await waitFor(() => expect(screen.getByText("Backup de terça feito")).toBeInTheDocument());

  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("exec-r2"));
  expect(scrolled).not.toHaveBeenCalledWith("exec-r1");
  const [first, second] = blocks();
  expect(second).toHaveAttribute("aria-current", "location");
  expect(first).not.toHaveAttribute("aria-current");
});

test("trocar a ancora na mesma tela leva a outra execucao", async () => {
  routineWithTwoRuns();
  window.history.replaceState(null, "", "#exec-r2");
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);
  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("exec-r2"));

  // O navegador troca a ancora e avisa a tela sozinho (jsdom tambem).
  act(() => {
    window.location.hash = "#exec-r1";
  });

  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("exec-r1"));
  expect(blocks()[0]).toHaveAttribute("aria-current", "location");
});

test("a thread longa pagina: as dez mais novas primeiro, o #n segue a contagem e Mostrar anteriores traz as outras", async () => {
  longRoutine(12);
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);

  await screen.findByRole("heading", { name: "Backup semanal" });
  await waitFor(() => expect(screen.getByText("resposta r12")).toBeInTheDocument());

  expect(blocks().map((block) => block.id)).toEqual(["exec-r3", "exec-r4", "exec-r5", "exec-r6", "exec-r7", "exec-r8", "exec-r9", "exec-r10", "exec-r11", "exec-r12"]);
  expect(within(blocks()[0]).getByRole("heading", { name: /Execução #3/ })).toBeInTheDocument();
  expect(screen.queryByText("resposta r1")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Mostrar anteriores" }));

  await waitFor(() => expect(screen.getByText("resposta r1")).toBeInTheDocument());
  expect(blocks().map((block) => block.id).slice(0, 3)).toEqual(["exec-r1", "exec-r2", "exec-r3"]);
  expect(screen.queryByRole("button", { name: "Mostrar anteriores" })).toBeNull();
});

test("a ancora de uma execucao antiga abre a janela ate ela", async () => {
  longRoutine(25);
  window.history.replaceState(null, "", "#exec-r12");
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);

  await waitFor(() => expect(scrolled).toHaveBeenCalledWith("exec-r12"));
  const ids = blocks().map((block) => block.id);
  expect(ids[0]).toBe("exec-r12");
  expect(ids.at(-1)).toBe("exec-r25");
  expect(screen.getByRole("button", { name: "Mostrar anteriores" })).toBeInTheDocument();
});

test("uma thread de chat nunca abre a leitura: vai ao chat com a conversa carregada e volta ao detalhe da thread", async () => {
  install({
    "agent-threads": [threadFixture({ id: "t1", kind: "chat" })],
    "agent-runs": [agentRunFixture({ id: "r1", threadId: "t1", conversationId: "t1", status: "succeeded", prompt: "organize a semana" })],
    "agent-run-updates": [runUpdate("r1", 1, "message", { role: "assistant", text: "pronto" })],
  });
  const opened: Array<string | undefined> = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail?.conversation?.id);
  window.addEventListener(hubOpenEvent, onOpen);

  render(<ThreadConversationScreen userId="user-1" threadId="t1" />);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/user-1/execucoes/threads/t1"));
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual(["t1"]);
  expect(screen.queryByRole("list", { name: "Execuções da thread" })).toBeNull();
  expect(screen.queryByText("pronto")).toBeNull();
});

test("a ancora de uma thread de chat leva o chat ao turno daquela execucao; Responder (?responder=1) leva tambem o foco", async () => {
  install({
    "agent-threads": [threadFixture({ id: "t1", kind: "chat" })],
    "agent-runs": [
      agentRunFixture({ id: "r1", threadId: "t1", conversationId: "t1", prompt: "primeiro" }),
      agentRunFixture({ id: "r2", threadId: "t1", conversationId: "t1", prompt: "segundo" }),
    ],
  });
  const opened: Array<HubOpenDetail["conversation"]> = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail?.conversation);
  window.addEventListener(hubOpenEvent, onOpen);

  window.history.replaceState(null, "", "/user-1/execucoes/threads/t1/conversa#exec-r2");
  const first = render(<ThreadConversationScreen userId="user-1" threadId="t1" />);
  await waitFor(() => expect(opened).toHaveLength(1));
  first.unmount();

  router.replace.mockClear();
  window.history.replaceState(null, "", "/user-1/execucoes/threads/t1/conversa?responder=1#exec-r1");
  render(<ThreadConversationScreen userId="user-1" threadId="t1" />);
  await waitFor(() => expect(opened).toHaveLength(2));
  window.removeEventListener(hubOpenEvent, onOpen);
  window.history.replaceState(null, "", "/");

  expect(opened).toEqual([{ id: "t1", runId: "r2" }, { id: "t1", runId: "r1", focus: true }]);
});

test("a thread que nao existe diz que nao foi encontrada", async () => {
  install({});
  render(<ThreadConversationScreen userId="user-1" threadId="nada" />);

  expect(await screen.findByText("Thread não encontrada.")).toBeInTheDocument();
});

test("o voltar leva ao detalhe da thread", async () => {
  routineWithTwoRuns();
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  expect(screen.getByRole("link", { name: "Voltar à thread" })).toHaveAttribute("href", "/user-1/execucoes/threads/routine-1");
});

test("a execucao barrada por prompt injection diz o motivo, sem o codigo", async () => {
  const origin = { source: "gmail" as const, tool: "read_email" };
  install({
    "agent-threads": [threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" })],
    "agent-runs": [agentRunFixture({ id: "r1", threadId: "routine-1", kind: "scheduled-run", status: "failed", error: promptInjectionMessage(origin), projectId: "p-casa" })],
  });
  render(<ThreadConversationScreen userId="user-1" threadId="routine-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent(promptInjectionText(origin));
  expect(screen.queryByText(/prompt_injection/)).toBeNull();
});
