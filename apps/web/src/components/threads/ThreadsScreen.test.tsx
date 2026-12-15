import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, FAKE_ROUTINE_RULE } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture } from "@/test/fake-api/threads";
import { threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";
import { motion } from "@repo/theme";
import { SWIPE_STOP_PX } from "./SwipeRow";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ThreadsScreen } = await import("./ThreadsScreen");
const { SectionMenu } = await import("@/components/shell/section-menu");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");
const work = projectFixture("p-trabalho", "Trabalho");

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea],
    seed: {
      projects: [home, work],
      "agent-runs": [
        agentRunFixture({ id: "r1", threadId: "t-review", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
        agentRunFixture({ id: "r2", threadId: "t-review", prompt: "agora a de sexta", status: "failed", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
        agentRunFixture({ id: "r3", threadId: "t-recent", prompt: "resuma os e-mails", status: "succeeded", projectId: "p-trabalho", createdAt: "2026-12-11T10:00:00.000Z" }),
        agentRunFixture({ id: "r4", threadId: "t-routine", kind: "scheduled-run", prompt: "resumo da manhã", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T07:00:00.000Z" }),
        agentRunFixture({ id: "r5", threadId: "t-done", prompt: "pesquise passagens", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-10T07:00:00.000Z" }),
        agentRunFixture({ id: "r6", threadId: "t-res", prompt: "leia o relatório", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T08:00:00.000Z" }),
      ],
      "agent-threads": [
        threadFixture({ id: "t-review", situation: "awaiting_review" }),
        threadFixture({ id: "t-routine", kind: "routine", title: "Resumo da manhã" }),
        threadFixture({ id: "t-done", situation: "finished" }),
        threadFixture({ id: "t-res", situation: "reserved" }),
        threadFixture({ id: "t-empty", kind: "routine", title: "Backup semanal", projectId: "p-casa" }),
        threadFixture({
          id: "t-once", kind: "routine", title: "Voos de março", projectId: "p-casa",
          schedule: { mode: "once", nextRunAt: "2026-12-20T12:00:00.000Z", rule: { ...FAKE_ROUTINE_RULE, mode: "once" }, description: "Pesquise voos", agentName: "Viagens" },
        }),
      ],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
/** A aba de uma situacao; o nome acessivel dela e "Reservadas, 2". */
const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name},`) });
const countOf = (name: string) => Number(tab(name).getAttribute("aria-label")?.split(", ")[1]);
/** Abre a aba da situacao e devolve o painel dela: so uma aba fica aberta por vez. */
function group(name: string): HTMLElement {
  fireEvent.click(tab(name));
  return screen.getByRole("tabpanel");
}
/** A tela carregou: as abas estao la. */
const loaded = () => screen.findByRole("tab", { name: /^Aguardando revisão,/ });
const titles = (region: HTMLElement) => [...region.querySelectorAll("[data-part=title]")].map((title) => title.textContent);
const putCalls = () => api.calls.filter((call) => call.method === "PUT");
const rowOf = (name: RegExp) => screen.getByRole("link", { name }).closest("li") as HTMLElement;
/** O elemento que desliza da linha: o pai do link. */
const slider = (name: RegExp) => screen.getByRole("link", { name }).parentElement as HTMLElement;

/** Um toque: o jsdom nao tem o tipo de ponteiro, entao o gesto usa o mouse com o nome do ponteiro (o React le `clientX` dele). */
const pointer = (target: HTMLElement, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y = 10) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
/** Arrasta o dedo de `from` ate `to` (com uma parada no caminho) e solta, a menos que `hold`. */
function drag(target: HTMLElement, dx: number, options: { hold?: boolean; dy?: number } = {}) {
  pointer(target, "pointerdown", 200);
  pointer(target, "pointermove", 200 + dx / 2, 10 + (options.dy ?? 0) / 2);
  pointer(target, "pointermove", 200 + dx, 10 + (options.dy ?? 0));
  if (!options.hold) pointer(target, "pointerup", 200 + dx, 10 + (options.dy ?? 0));
}
const FAR = SWIPE_STOP_PX + 80;

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("as situacoes sao quatro abas, nesta ordem, com a contagem; entra em Aguardando revisao e so uma fica aberta", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const tabs = within(screen.getByRole("tablist", { name: "Threads por situação" })).getAllByRole("tab");
  expect(tabs.map((entry) => entry.getAttribute("aria-label"))).toEqual(["Aguardando revisão, 2", "Reservadas, 2", "Rotinas, 2", "Finalizadas, 1"]);
  expect(tabs.map((entry) => entry.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
  // Nenhuma aba escreve o nome: cada uma mostra so o glifo e a contagem, e o nome vai no rotulo.
  expect(tabs.map((entry) => entry.textContent)).toEqual(["2", "2", "2", "1"]);
  expect(tabs.every((entry) => entry.querySelector("svg"))).toBe(true);
  expect(tabs.map((entry) => entry.getAttribute("data-color"))).toEqual(["foreground", "warning", "routine", "success"]);
  expect(tabs.map((entry) => entry.style.getPropertyValue("--a"))).toEqual(["1.000", "0.000", "0.000", "0.000"]);
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(titles(group("Reservadas"))).toEqual(["Voos de março", "leia o relatório"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Finalizadas"))).toEqual(["pesquise passagens"]);
  expect(tab("Finalizadas")).toHaveAttribute("aria-selected", "true");
  expect(tab("Aguardando revisão")).toHaveAttribute("aria-selected", "false");
  expect(screen.queryByText("Sem marcação")).toBeNull();
});

test("as setas trocam de aba, e a aba vazia continua na faixa com zero", async () => {
  install({ "agent-threads": [threadFixture({ id: "t-review", situation: "awaiting_review" })] });
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  fireEvent.keyDown(tab("Aguardando revisão"), { key: "ArrowRight" });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(countOf("Reservadas")).toBe(0);
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Nenhuma thread aqui.");
  fireEvent.keyDown(tab("Reservadas"), { key: "ArrowLeft" });
  expect(tab("Aguardando revisão")).toHaveAttribute("aria-selected", "true");
});

test("a barra tem Nova tarefa agendada e Nova conversa, e nao leva mais a lista das agendadas", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const nav = screen.getByRole("navigation", { name: "Navegação das execuções" });
  expect(within(nav).getByRole("link", { name: "Voltar à agenda" })).toHaveAttribute("href", "/user-1");
  expect(within(nav).getByText("Execuções")).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: "Nova tarefa agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/nova");
  // Nova conversa abre o chat do robo da barra inferior numa conversa nova, sem sair da tela.
  const requests: HubOpenDetail[] = [];
  const listen = (request: object) => requests.push((request as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, listen);
  fireEvent.click(within(nav).getByRole("button", { name: "Nova conversa" }));
  window.removeEventListener(hubOpenEvent, listen);
  expect(requests).toEqual([{ fresh: true }]);
  expect(within(nav).queryByRole("link", { name: "Tarefas agendadas" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Threads" })).toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
});

test("a thread aguardando resposta mostra Aguardando resposta na linha, fica no grupo da decisao e nao dispara releitura automatica", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install({
      "agent-runs": [agentRunFixture({ id: "r9", threadId: "t-ask", conversationId: "t-ask", prompt: "qual o dia?", status: "awaiting_user", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" })],
      "agent-threads": [threadFixture({ id: "t-ask", kind: "chat", situation: "reserved" })],
    });
    render(<ThreadsScreen userId="user-1" />);
    await loaded();
    const reserved = group("Reservadas");

    // A situacao e a decisao da pessoa (Reservadas); o status e o do agente (parou numa pergunta): as duas coisas aparecem juntas.
    expect(within(reserved).getByText("Aguardando resposta")).toBeInTheDocument();
    expect(titles(reserved)).toEqual(["qual o dia?"]);

    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("a linha tem duas linhas: o titulo com o status na ponta direita, e embaixo o projeto e depois a data; sem icone de situacao, balao nem contagem", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const row = within(screen.getByRole("tabpanel")).getByRole("link", { name: /^organize a semana/ });
  expect(row).toHaveAttribute("href", "/user-1/execucoes/threads/t-review");
  // O status e o da ULTIMA execucao (a que falhou), nao o da primeira.
  const head = row.querySelector("[data-part=title]")?.parentElement as HTMLElement;
  expect(head).toHaveTextContent(/^organize a semanaFalhou$/);
  const meta = head.nextElementSibling as HTMLElement;
  expect(meta.firstElementChild).toHaveTextContent("Casa");
  expect(meta.children).toHaveLength(2);
  const li = row.closest("li") as HTMLElement;
  expect(within(li).queryByRole("button")).toBeNull();
  expect(within(li).queryByText(/execuç/)).toBeNull();
  expect(within(li).queryByRole("link", { name: /^Conversa de/ })).toBeNull();
});

test("a agendada de uma vez que ainda nao disparou, e a rotina sem execucao, mostram Agendada", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  group("Reservadas");
  expect(within(rowOf(/^Voos de março/)).getByText("Agendada")).toBeInTheDocument();
  group("Rotinas");
  expect(within(rowOf(/^Backup semanal/)).getByText("Agendada")).toBeInTheDocument();
  // A rotina que ja disparou mostra o status da ultima execucao.
  expect(within(rowOf(/^Resumo da manhã/)).getByText("Concluída")).toBeInTheDocument();
});

test("a agendada de uma vez enquanto roda mostra o status da execucao, nao Agendada", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "r-once", threadId: "t-once", kind: "scheduled-run", prompt: "Voos de março", status: "running", projectId: "p-casa", createdAt: "2026-12-14T12:00:00.000Z" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const row = within(group("Reservadas")).getByRole("link", { name: /^Voos de março/ });
  expect(within(row).queryByText("Agendada")).toBeNull();
  expect(row.querySelector("[data-status=running]")).not.toBeNull();
});

test("deslizar para a direita finaliza: a parada arma, a gravacao parte ao soltar, a linha fecha no lugar e so entao sai da aba", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const target = slider(/^organize a semana/);
  drag(target, 40, { hold: true });
  expect(screen.getByRole("img", { name: "Finalizar" })).toHaveAttribute("data-armed", "false");
  expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "drag");
  pointer(target, "pointermove", 200 + FAR);
  expect(screen.getByRole("img", { name: "Finalizar" })).toHaveAttribute("data-armed", "true");
  pointer(target, "pointerup", 200 + FAR);

  // A gravacao parte ao soltar; a linha ainda esta na aba, confirmando.
  expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "confirm");
  await waitFor(() => expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/threads/t-review/situation", { situation: "finished" }]]));
  // As abas contam, e a de destino toma a cor da acao enquanto a linha fecha.
  await waitFor(() => expect(tab("Finalizadas")).toHaveAttribute("data-landing", "success"));
  expect(countOf("Finalizadas")).toBe(2);
  expect(countOf("Aguardando revisão")).toBe(1);
  expect(titles(screen.getByRole("tabpanel"))).toContain("organize a semana");

  await waitFor(() => expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails"]));
  expect(tab("Finalizadas")).not.toHaveAttribute("data-landing");
  expect(titles(group("Finalizadas")).sort()).toEqual(["organize a semana", "pesquise passagens"]);
});

test("a tela segue a animacao, nao a rede: com o servidor respondendo antes de a linha fechar, as abas so contam no fechar", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();
  vi.useFakeTimers();
  try {
    drag(slider(/^organize a semana/), FAR);
    await act(async () => { await vi.advanceTimersByTimeAsync(motion.swipeConfirm - 10); });

    // O PUT ja voltou, mas a linha ainda confirma na parada: situacao e contagens de antes.
    expect(putCalls()).toHaveLength(1);
    expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "confirm");
    expect([countOf("Aguardando revisão"), countOf("Finalizadas")]).toEqual([2, 1]);

    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "close");
    expect([countOf("Aguardando revisão"), countOf("Finalizadas")]).toEqual([1, 2]);
  } finally {
    vi.useRealTimers();
  }
});

test("deslizar para a esquerda reserva a thread (Reservadas) e grava", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const target = slider(/^organize a semana/);
  drag(target, -40, { hold: true });
  expect(screen.getByRole("img", { name: "Reservar" })).toBeInTheDocument();
  pointer(target, "pointermove", 200 - FAR);
  pointer(target, "pointerup", 200 - FAR);

  await waitFor(() => expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails"]));
  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/threads/t-review/situation", { situation: "reserved" }]]);
  expect(titles(group("Reservadas"))).toContain("organize a semana");
});

test("em Reservadas deslizar para a esquerda volta a Aguardando revisao, e em Finalizadas deslizar para a direita tambem", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  group("Reservadas");
  const reserved = slider(/^leia o relatório/);
  drag(reserved, -40, { hold: true });
  expect(screen.getByRole("img", { name: "Aguardando revisão" })).toBeInTheDocument();
  pointer(reserved, "pointermove", 200 - FAR);
  pointer(reserved, "pointerup", 200 - FAR);
  await waitFor(() => expect(titles(screen.getByRole("tabpanel"))).not.toContain("leia o relatório"));
  expect(titles(group("Aguardando revisão"))).toContain("leia o relatório");

  group("Finalizadas");
  drag(slider(/^pesquise passagens/), FAR);
  await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveTextContent("Nenhuma thread aqui."));
  expect(titles(group("Aguardando revisão"))).toContain("pesquise passagens");
  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([
    ["/api/threads/t-res/situation", { situation: "awaiting_review" }],
    ["/api/threads/t-done/situation", { situation: "awaiting_review" }],
  ]);
});

test("abaixo do limite a linha volta ao lugar e nada grava; na vertical a lista rola e a linha nao anda", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const target = slider(/^organize a semana/);
  drag(target, SWIPE_STOP_PX - 30);
  await waitFor(() => expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "idle"));
  expect(screen.queryByRole("img", { name: "Finalizar" })).toBeNull();

  drag(target, 12, { dy: 60 });
  expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "idle");
  expect(screen.queryByRole("img", { name: "Finalizar" })).toBeNull();

  pointer(target, "pointerdown", 200);
  pointer(target, "pointermove", 280);
  pointer(target, "pointercancel", 280);
  await waitFor(() => expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "idle"));

  expect(putCalls()).toHaveLength(0);
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails", "organize a semana"]);
});

test("o toque abre o detalhe, mas o clique que fecha um arraste e engolido", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const link = screen.getByRole("link", { name: /^organize a semana/ });
  expect(link).toHaveAttribute("href", "/user-1/execucoes/threads/t-review");
  expect(link).toHaveAttribute("draggable", "false");
  // O clique "chega" quando passa pela linha ate o documento; o que o arraste engole para na linha. O ouvinte tambem impede a navegacao do jsdom.
  const clickReaches = (): boolean => {
    let reached = false;
    const onClick = (event: Event) => {
      reached = !event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", onClick);
    fireEvent.click(link);
    document.removeEventListener("click", onClick);
    return reached;
  };
  expect(clickReaches()).toBe(true);

  drag(link.parentElement as HTMLElement, SWIPE_STOP_PX - 30);
  expect(clickReaches()).toBe(false);
  // Passado o arraste, o toque seguinte volta a abrir o detalhe.
  expect(clickReaches()).toBe(true);
});

test("a rotina e a agendada de uma vez nao deslizam", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  for (const [situation, name] of [["Rotinas", /^Resumo da manhã/], ["Rotinas", /^Backup semanal/], ["Reservadas", /^Voos de março/]] as const) {
    group(situation);
    drag(slider(name), FAR, { hold: true });
    expect(screen.queryByRole("img", { name: "Finalizar" })).toBeNull();
    pointer(slider(name), "pointerup", 200 + FAR);
    drag(slider(name), -FAR);
    expect(rowOf(name)).toHaveAttribute("data-phase", "idle");
  }
  expect(putCalls()).toHaveLength(0);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Reservadas"))).toEqual(["Voos de março", "leia o relatório"]);
});

test("a situacao que o servidor recusa volta a linha ao grupo de antes e avisa", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  net.authedFetch.mockImplementationOnce(async () => { throw new Error("offline"); });
  drag(slider(/^organize a semana/), FAR);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a situação");
  // A linha refeita volta a ser uma linha comum, no lugar de antes, e as contagens tambem.
  await waitFor(() => expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "idle"));
  expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(countOf("Aguardando revisão")).toBe(2);
  expect(tab("Finalizadas")).not.toHaveAttribute("data-landing");
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(within(group("Finalizadas")).queryByText("organize a semana")).toBeNull();
});

test("sem thread ativa nao ha faixa Em andamento", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  expect(screen.queryByRole("region", { name: "Em andamento" })).toBeNull();
  expect(screen.queryByText("Em andamento")).toBeNull();
});

test("Em andamento aceita threads de qualquer tipo, pelo status da ultima execucao, e vem antes dos grupos", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a1", threadId: "t-fila", prompt: "na fila", status: "queued", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
      agentRunFixture({ id: "a2", threadId: "t-roda", kind: "scheduled-run", prompt: "rodando", status: "running", projectId: "p-casa", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a3", threadId: "t-pergunta", conversationId: "t-pergunta", prompt: "qual o dia?", status: "awaiting_user", projectId: "p-casa", createdAt: "2026-12-11T09:20:00.000Z" }),
      agentRunFixture({ id: "a4", threadId: "t-pronta", prompt: "pronta", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
    ],
    "agent-threads": [threadFixture({ id: "t-pergunta", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);

  const strip = await screen.findByRole("region", { name: "Em andamento" });
  expect(within(strip).getByRole("heading", { name: /Em andamento/ })).toHaveTextContent("3");
  expect(titles(strip)).toEqual(["qual o dia?", "rodando", "na fila"]);
  const waiting = within(strip).getByRole("link", { name: /^qual o dia\?/ });
  expect(waiting).toHaveAttribute("href", "/user-1/execucoes/threads/t-pergunta");
  expect(within(waiting).getByText("Aguardando resposta")).toBeInTheDocument();
  expect(within(strip).getByRole("link", { name: /^rodando/ })).toHaveTextContent("Em andamento");
  expect(within(strip).getByRole("link", { name: /^na fila/ })).toHaveTextContent("Na fila");
  // A faixa vem antes dos grupos.
  expect(strip.compareDocumentPosition(screen.getByRole("tablist", { name: "Threads por situação" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("a seta da faixa abre a conversa no momento atual: o chat no turno, ou a leitura da thread", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a2", threadId: "t-roda", kind: "scheduled-run", prompt: "rodando", status: "running", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a3", threadId: "t-pergunta", conversationId: "t-pergunta", prompt: "qual o dia?", status: "awaiting_user", createdAt: "2026-12-11T09:20:00.000Z" }),
    ],
    "agent-threads": [threadFixture({ id: "t-pergunta", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  const strip = await screen.findByRole("region", { name: "Em andamento" });

  expect(within(strip).getByRole("link", { name: "Abrir a conversa de “rodando”" })).toHaveAttribute("href", "/user-1/execucoes/threads/t-roda/conversa#exec-a2");
  const opened: unknown[] = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, onOpen);
  fireEvent.click(within(strip).getByRole("link", { name: "Abrir a conversa de “qual o dia?”" }));
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual([{ conversation: { id: "t-pergunta", runId: "a3" } }]);
});

/** A lista com a gaveta de filtros da barra aberta (a que Tarefas, Agenda e Artefatos usam): a busca e as fichas moram nela. */
async function renderWithDrawer() {
  render(
    <>
      <ThreadsScreen userId="user-1" />
      <SectionMenu id="menu-execucoes" section="threads" title="Execuções" open onClose={() => {}} />
    </>,
  );
  const drawer = within(screen.getByRole("region", { name: "Opções de execuções" }));
  // As fichas de projeto chegam com os projetos, que carregam a parte da lista.
  await drawer.findByRole("button", { name: "Casa" });
  return drawer;
}
const search = (drawer: ReturnType<typeof within>, text: string) => fireEvent.change(drawer.getByRole("searchbox", { name: "Buscar nas execuções" }), { target: { value: text } });
const chip = (drawer: ReturnType<typeof within>, name: string) => drawer.getByRole("button", { name });

test("a lista mantem a barra inferior, de onde a gaveta de filtros abre (o detalhe da thread a esconde)", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  expect(screen.getByRole("main")).toHaveAttribute("data-keeps-bar", "true");
});

test("a gaveta de filtros tem a busca e uma ficha por projeto, e o titulo conta as threads", async () => {
  const drawer = await renderWithDrawer();
  await loaded();

  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("7");
  expect(drawer.getByRole("group", { name: "Projeto" })).toBeInTheDocument();
  expect(chip(drawer, "Casa")).toHaveAttribute("aria-pressed", "false");
  expect(chip(drawer, "Trabalho")).toHaveAttribute("aria-pressed", "false");
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toBeInTheDocument();
  expect(drawer.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
});

test("a busca por titulo e a ficha de projeto filtram as threads em todos os grupos", async () => {
  const drawer = await renderWithDrawer();
  await loaded();

  fireEvent.click(chip(drawer, "Trabalho"));
  expect(countOf("Reservadas")).toBe(0);
  expect(countOf("Rotinas")).toBe(0);
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails"]);
  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("1 de 7");
  expect(drawer.getByRole("button", { name: "Limpar filtros" })).toBeInTheDocument();

  fireEvent.click(chip(drawer, "Trabalho"));
  fireEvent.click(chip(drawer, "Casa"));
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  search(drawer, "manhã");
  expect(countOf("Aguardando revisão")).toBe(0);
  expect(titles(group("Rotinas"))).toEqual(["Resumo da manhã"]);
});

test("Limpar volta a lista inteira", async () => {
  const drawer = await renderWithDrawer();
  await loaded();

  fireEvent.click(chip(drawer, "Trabalho"));
  search(drawer, "e-mails");
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails"]);
  fireEvent.click(drawer.getByRole("button", { name: "Limpar filtros" }));

  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toHaveValue("");
  expect(chip(drawer, "Trabalho")).toHaveAttribute("aria-pressed", "false");
});

test("sem resultado a lista diz que nada combina e oferece limpar", async () => {
  const drawer = await renderWithDrawer();
  await loaded();

  search(drawer, "nada disso existe");
  expect(await screen.findByText("Nenhuma thread encontrada")).toBeInTheDocument();
  expect(screen.getByText("Nada combina com a busca ou o projeto escolhido.")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Limpar filtros" }));

  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toHaveValue("");
});

test("a faixa Em andamento continua mostrando o que anda, com filtro e ate quando nada combina", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a1", threadId: "t-roda", prompt: "rodando agora", status: "running", projectId: "p-trabalho", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a2", threadId: "t-casa", prompt: "arrume a casa", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:20:00.000Z" }),
    ],
    "agent-threads": [],
  });
  const drawer = await renderWithDrawer();
  await screen.findByRole("region", { name: "Em andamento" });

  fireEvent.click(chip(drawer, "Casa"));
  expect(titles(screen.getByRole("region", { name: "Em andamento" }))).toEqual(["rodando agora"]);
  expect(titles(group("Aguardando revisão"))).toEqual(["arrume a casa"]);

  search(drawer, "nada disso existe");
  expect(await screen.findByText("Nenhuma thread encontrada")).toBeInTheDocument();
  expect(titles(screen.getByRole("region", { name: "Em andamento" }))).toEqual(["rodando agora"]);
});

test("sem nenhuma thread o aviso leva ao assistente; lista que nao carrega mostra o erro e Tentar de novo recarrega", async () => {
  install({ "agent-runs": [], "agent-threads": [] });
  const first = render(<ThreadsScreen userId="user-1" />);
  expect(await screen.findByText("Nenhuma execução ainda")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir o assistente" })).toHaveAttribute("href", "/user-1/assistente");
  first.unmount();

  net.authedFetch.mockReset();
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  net.authedFetch.mockImplementation(api.authedFetch);
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

const withReducedMotion = <T,>(run: () => T): T => {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  try {
    return run();
  } finally {
    window.matchMedia = original;
  }
};

test("arrastar na faixa de situacao troca de aba pelo trilho; a lista de baixo acompanha", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  withReducedMotion(() => {
    const target = tab("Aguardando revisão");
    pointer(target, "pointerdown", 700);
    pointer(target, "pointermove", 600);
    // Mais de meio painel (a janela do jsdom tem 1024): assenta no vizinho sem depender da velocidade do relogio.
    pointer(target, "pointermove", 100);
    pointer(target, "pointerup", 100);
  });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
  expect(titles(screen.getByRole("tabpanel"))).toEqual(["Voos de março", "leia o relatório"]);
});

test("arrastar a partir do meio da lista desliza a linha e nao troca de aba", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const target = slider(/^organize a semana/);
  pointer(target, "pointerdown", 400);
  pointer(target, "pointermove", 380);
  pointer(target, "pointermove", 340);
  expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "drag");
  pointer(target, "pointerup", 340);
  expect(tab("Aguardando revisão")).toHaveAttribute("aria-selected", "true");
  expect(titles(screen.getByRole("tabpanel"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(putCalls()).toHaveLength(0);
});

test("um arrasto que comeca a ate 24 px da borda troca de aba e a linha embaixo nem comeca a deslizar", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await loaded();

  const target = slider(/^organize a semana/);
  withReducedMotion(() => {
    pointer(target, "pointerdown", 6);
    pointer(target, "pointermove", 6);
    pointer(target, "pointermove", -600);
    expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "idle");
    pointer(target, "pointerup", -600);
  });
  expect(tab("Reservadas")).toHaveAttribute("aria-selected", "true");
});
