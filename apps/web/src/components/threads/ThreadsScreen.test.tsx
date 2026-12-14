import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea, FAKE_ROUTINE_RULE } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture } from "@/test/fake-api/threads";
import { threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";
import { SWIPE_THRESHOLD_PX } from "./SwipeRow";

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
const group = (name: string) => screen.getByRole("region", { name });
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
const FAR = SWIPE_THRESHOLD_PX + 80;

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("as threads se repartem em quatro grupos, nesta ordem, sem Recentes nem fundo colorido, e Finalizadas vem recolhida", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const order = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label")).filter((name) => ["Aguardando revisão", "Reservadas", "Rotinas", "Finalizadas", "Reservados", "Recentes"].includes(name ?? ""));
  expect(order).toEqual(["Aguardando revisão", "Reservadas", "Rotinas", "Finalizadas"]);
  expect(group("Aguardando revisão")).not.toHaveAttribute("data-highlight");
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails", "organize a semana"]);
  expect(titles(group("Reservadas"))).toEqual(["Voos de março", "leia o relatório"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Finalizadas"))).toEqual([]);
  expect(screen.queryByText("Sem marcação")).toBeNull();
});

test("a barra tem Nova tarefa agendada e Nova conversa, e nao leva mais a lista das agendadas", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const nav = screen.getByRole("navigation", { name: "Navegação das execuções" });
  expect(within(nav).getByRole("link", { name: "Voltar à agenda" })).toHaveAttribute("href", "/user-1");
  expect(within(nav).getByText("Execuções")).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: "Nova tarefa agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/nova");
  expect(within(nav).getByRole("link", { name: "Nova conversa" })).toHaveAttribute("href", "/user-1/assistente");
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
    const reserved = await screen.findByRole("region", { name: "Reservadas" });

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
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const row = within(group("Aguardando revisão")).getByRole("link", { name: /^organize a semana/ });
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
  await screen.findByRole("region", { name: "Rotinas" });

  expect(within(rowOf(/^Voos de março/)).getByText("Agendada")).toBeInTheDocument();
  expect(within(rowOf(/^Backup semanal/)).getByText("Agendada")).toBeInTheDocument();
  // A rotina que ja disparou mostra o status da ultima execucao.
  expect(within(rowOf(/^Resumo da manhã/)).getByText("Concluída")).toBeInTheDocument();
});

test("a agendada de uma vez enquanto roda mostra o status da execucao, nao Agendada", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "r-once", threadId: "t-once", kind: "scheduled-run", prompt: "Voos de março", status: "running", projectId: "p-casa", createdAt: "2026-12-14T12:00:00.000Z" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Reservadas" });

  const row = within(group("Reservadas")).getByRole("link", { name: /^Voos de março/ });
  expect(within(row).queryByText("Agendada")).toBeNull();
  expect(row.querySelector("[data-status=running]")).not.toBeNull();
});

test("a gaveta de Finalizadas abre ao clicar", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Finalizadas" });

  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));

  expect(titles(group("Finalizadas"))).toEqual(["pesquise passagens"]);
});

test("deslizar para a direita finaliza: o simbolo cresce atras da linha, e passado o limite a thread vai a Finalizadas e grava (PUT)", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const target = slider(/^organize a semana/);
  drag(target, 60, { hold: true });
  const symbol = screen.getByRole("img", { name: "Finalizar" });
  expect(symbol).toHaveAttribute("data-armed", "false");
  expect(rowOf(/^organize a semana/)).toHaveAttribute("data-phase", "drag");
  pointer(target, "pointermove", 200 + FAR);
  expect(screen.getByRole("img", { name: "Finalizar" })).toHaveAttribute("data-armed", "true");
  pointer(target, "pointerup", 200 + FAR);

  await waitFor(() => expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails"]));
  await waitFor(() => expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/threads/t-review/situation", { situation: "finished" }]]));
  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));
  expect(titles(group("Finalizadas")).sort()).toEqual(["organize a semana", "pesquise passagens"]);
});

test("deslizar para a esquerda reserva a thread (Reservadas) e grava", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const target = slider(/^organize a semana/);
  drag(target, -60, { hold: true });
  expect(screen.getByRole("img", { name: "Reservar" })).toBeInTheDocument();
  pointer(target, "pointermove", 200 - FAR);
  pointer(target, "pointerup", 200 - FAR);

  await waitFor(() => expect(titles(group("Reservadas"))).toContain("organize a semana"));
  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/threads/t-review/situation", { situation: "reserved" }]]);
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails"]);
});

test("em Reservadas deslizar para a esquerda volta a Aguardando revisao, e em Finalizadas deslizar para a direita tambem", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Reservadas" });

  const reserved = slider(/^leia o relatório/);
  drag(reserved, -60, { hold: true });
  expect(screen.getByRole("img", { name: "Voltar para Aguardando revisão" })).toBeInTheDocument();
  pointer(reserved, "pointermove", 200 - FAR);
  pointer(reserved, "pointerup", 200 - FAR);
  await waitFor(() => expect(titles(group("Aguardando revisão"))).toContain("leia o relatório"));

  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));
  drag(slider(/^pesquise passagens/), FAR);
  await waitFor(() => expect(titles(group("Aguardando revisão"))).toContain("pesquise passagens"));
  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([
    ["/api/threads/t-res/situation", { situation: "awaiting_review" }],
    ["/api/threads/t-done/situation", { situation: "awaiting_review" }],
  ]);
});

test("abaixo do limite a linha volta ao lugar e nada grava; na vertical a lista rola e a linha nao anda", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const target = slider(/^organize a semana/);
  drag(target, SWIPE_THRESHOLD_PX - 30);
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
  await screen.findByRole("region", { name: "Aguardando revisão" });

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

  drag(link.parentElement as HTMLElement, SWIPE_THRESHOLD_PX - 30);
  expect(clickReaches()).toBe(false);
  // Passado o arraste, o toque seguinte volta a abrir o detalhe.
  expect(clickReaches()).toBe(true);
});

test("a rotina e a agendada de uma vez nao deslizam", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Rotinas" });

  for (const name of [/^Resumo da manhã/, /^Backup semanal/, /^Voos de março/]) {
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
  await screen.findByRole("region", { name: "Aguardando revisão" });

  net.authedFetch.mockImplementationOnce(async () => { throw new Error("offline"); });
  drag(slider(/^organize a semana/), FAR);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a situação");
  await waitFor(() => expect(titles(group("Aguardando revisão"))).toContain("organize a semana"));
  expect(within(group("Finalizadas")).queryByText("organize a semana")).toBeNull();
});

test("sem thread ativa nao ha faixa Em andamento", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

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
  expect(strip.compareDocumentPosition(screen.getByRole("region", { name: "Aguardando revisão" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
  await screen.findByRole("region", { name: "Aguardando revisão" });

  expect(screen.getByRole("main")).toHaveAttribute("data-keeps-bar", "true");
});

test("a gaveta de filtros tem a busca e uma ficha por projeto, e o titulo conta as threads", async () => {
  const drawer = await renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("7");
  expect(drawer.getByRole("group", { name: "Projeto" })).toBeInTheDocument();
  expect(chip(drawer, "Casa")).toHaveAttribute("aria-pressed", "false");
  expect(chip(drawer, "Trabalho")).toHaveAttribute("aria-pressed", "false");
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toBeInTheDocument();
  expect(drawer.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
});

test("a busca por titulo e a ficha de projeto filtram as threads em todos os grupos", async () => {
  const drawer = await renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.click(chip(drawer, "Trabalho"));
  expect(screen.queryByRole("region", { name: "Reservadas" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Rotinas" })).toBeNull();
  expect(titles(group("Aguardando revisão"))).toEqual(["resuma os e-mails"]);
  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("1 de 7");
  expect(drawer.getByRole("button", { name: "Limpar filtros" })).toBeInTheDocument();

  fireEvent.click(chip(drawer, "Trabalho"));
  fireEvent.click(chip(drawer, "Casa"));
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  search(drawer, "manhã");
  expect(screen.queryByRole("region", { name: "Aguardando revisão" })).toBeNull();
  expect(titles(group("Rotinas"))).toEqual(["Resumo da manhã"]);
});

test("Limpar volta a lista inteira", async () => {
  const drawer = await renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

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
  await screen.findByRole("region", { name: "Aguardando revisão" });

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
