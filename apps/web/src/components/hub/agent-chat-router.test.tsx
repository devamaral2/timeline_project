import type { AgentTraceDto, RequestDto, RequestTurnDto, TurnOptionDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { ChatOpenOptions } from "@/lib/agent-chat/use-agent-chat";
import { resetPersonAgentsStore } from "@/lib/model-picker/person-agents-store";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { externalWritesArea } from "@/test/fake-api/external-writes";
import { personAgentsArea } from "@/test/fake-api/person-agents";
import { advanceRequest, advanceTurn, modelOptionsFixture, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { transcriptionArea } from "@/test/fake-api/transcription";
import { AgentChatPanel, useAgendaChat } from "./agent-chat-panel";

// O Roteador na conversa (spec #509, #518): quem respondeu, o estado enquanto ele escolhe e a pergunta com opcoes.
const { session, net } = vi.hoisted(() => ({
  session: { user: { userId: "user-1", name: "Ana", email: null } as { userId: string } | null, ready: true },
  net: { authedFetch: vi.fn() },
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));
vi.mock("@/components/agenda/agenda-refresh", () => ({ requestAgendaRefresh: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const CHAT = "01JCHAT0000000000000000001";
const RESEARCHER = { id: "ag-researcher", name: "Pesquisador", icon: "search" as const };
const OPTIONS: TurnOptionDto[] = [
  { id: "1", text: "Pesquisar voos e hotéis", agent: RESEARCHER },
  { id: "2", text: "Conferir o roteiro pronto", agent: { id: "ag-gone", name: "Roteirista", icon: "plane" } },
  { id: "3", text: "Pôr as datas na agenda" },
];
const QUESTION = "O que você quer fazer com a viagem para Recife?";

let api: FakeApi;
let open: (id: string, options?: ChatOpenOptions) => Promise<void> = async () => {};

const requests = () => api.store.table<RequestDto>("requests");
const posts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests");
const bodies = () => posts().map((call) => call.body as Record<string, unknown>);

function setup(seed?: { turns: RequestTurnDto[] }) {
  api = createFakeApi({
    areas: [requestsArea({ model: "on", modelOptions: modelOptionsFixture() }), personAgentsArea(), transcriptionArea, externalWritesArea()],
    ...(seed
      ? {
        seed: {
          requests: [requestFixture({
            id: CHAT, kind: "chat", title: "Viagem", turns: seed.turns, turnId: seed.turns.at(-1)?.id, status: seed.turns.at(-1)?.status,
            text: seed.turns.at(-1)?.text,
          })],
        },
      }
      : {}),
  });
  if (seed) api.store.table<string>("requestOwners").set(CHAT, "user-1");
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

function Harness({ pollMs = 5 }: { pollMs?: number }) {
  const agenda = useAgendaChat({ live: true, pollMs });
  open = agenda.chat.openConversation;
  return <AgentChatPanel {...agenda} />;
}

const field = () => screen.getByRole("textbox", { name: "Mensagem para a IA" });
const log = () => screen.getByRole("log");

function ask(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.submit(field().closest("form") as HTMLFormElement);
}

/** O id da conversa do pedido numero `count`, depois que a API o aceitou. */
async function accepted(count: number): Promise<string> {
  await waitFor(() => expect(posts()).toHaveLength(count));
  await waitFor(() => expect(requests().size).toBeGreaterThan(0));
  return [...requests().keys()][0] as string;
}

async function answer(count: number, change: Parameters<typeof advanceTurn>[2]) {
  const id = await accepted(count);
  advanceTurn(api, id, change);
}

const question = { status: "waiting" as const, message: QUESTION, options: OPTIONS };

/** Envia o pedido e espera a pergunta do Roteador na conversa. */
async function askedByRouter() {
  render(<Harness />);
  ask("Veja a viagem para Recife");
  await answer(1, question);
  return await screen.findByRole("group", { name: "Escolha uma resposta" });
}

const optionsIn = (group: HTMLElement) => within(group).getAllByRole("button");
const option = (name: string, scope: HTMLElement = log()) => within(scope).getByRole("button", { name: new RegExp(`^${name}`) });

function turn(overrides: Partial<RequestTurnDto> & { id: string }): RequestTurnDto {
  return {
    runId: `run-${overrides.id}`, route: "steps", status: "completed", text: "mensagem", createdAt: "2026-11-28T07:42:00-03:00",
    finishedAt: "2026-11-28T07:43:00-03:00", steps: [], entities: [], ...overrides,
  };
}

beforeEach(() => {
  resetPersonAgentsStore();
  session.user = { userId: "user-1" };
  setup();
});

describe("quem respondeu", () => {
  test("o cabecalho traz o icone e o nome do agente, e o rodape o modelo, o esforco e a conexao com que ele respondeu", async () => {
    render(<Harness />);
    ask("Onde o queijo está mais barato?");
    // O agente tem modelo proprio: o rodape e o dele, nao o da conversa.
    await answer(1, {
      status: "completed", message: "No mercado da avenida.", agent: RESEARCHER,
      answeredBy: { provider: "openai", model: "gpt-6.2-sol", effort: "high" },
    });

    const name = await within(log()).findByText("Pesquisador");
    expect(name.parentElement?.querySelector("[data-icon]")).toHaveAttribute("data-icon", "search");
    expect(within(log()).getByText("gpt 6.2 sol · alto · openai")).toBeInTheDocument();
  });

  test("sem agente quem respondeu e a Conversa; sem esforco gravado o rodape nao inventa um", async () => {
    render(<Harness />);
    ask("o que tenho hoje?");
    await answer(1, { status: "completed", message: "Um treino.", answeredBy: { provider: "claude_code", model: "haiku" } });

    const name = await within(log()).findByText("Conversa");
    expect(name.parentElement?.querySelector("[data-icon]")).toHaveAttribute("data-icon", "conversation");
    expect(within(log()).getByText("haiku · claude (local)")).toBeInTheDocument();
  });

  test("no modo modelo, sem agente, quem responde e a Conversa, na resposta que chega e na conversa recarregada", async () => {
    const headers = () => [...log().querySelectorAll("[data-reply-by]")].map((header) => [header.textContent, header.querySelector("[data-icon]")?.getAttribute("data-icon")]);
    const first = render(<Harness />);
    ask("/openai oi");
    await waitFor(() => expect(requests().size).toBe(1));
    const conversation = [...requests().keys()][0] as string;
    advanceTurn(api, conversation, { status: "completed", message: "Olá.", answeredBy: { provider: "openai", model: "gpt-6.2-sol", effort: "low" } });

    await within(log()).findByText("Olá.");
    expect(headers()).toEqual([["Conversadiario", "conversation"]]);

    first.unmount();
    render(<Harness pollMs={60_000} />);
    await act(async () => { await open(conversation); });
    expect(headers()).toEqual([["Conversadiario", "conversation"]]);
    expect(within(log()).getByText("gpt 6.2 sol · baixo · openai")).toBeInTheDocument();
  });

  test("a conversa carregada mostra o agente de cada turno como era na epoca, mesmo removido, e a antiga sem modelo segue legivel", async () => {
    setup({
      turns: [
        turn({ id: "t1", text: "antigo", message: "Resposta antiga." }),
        turn({ id: "t2", text: "novo", message: "Arroz de forno.", agent: { id: "ag-removido", name: "Nutrição", icon: "apple" } }),
      ],
    });
    render(<Harness />);
    await act(async () => { await open(CHAT); });

    expect(within(log()).getByText("Resposta antiga.")).toBeInTheDocument();
    const names = [...log().querySelectorAll("[data-reply-by]")].map((header) => header.textContent);
    expect(names).toEqual(["Conversadiario", "Nutriçãodiario"]);
  });
});

describe("enquanto o Roteador escolhe", () => {
  const routing: AgentTraceDto = {
    route: "steps", status: "running", startedAt: "2026-11-11T12:00:00.000Z", durationMs: 1, fields: [],
    entries: [{ id: "r", kind: "routing", label: "Roteamento do pedido", status: "running", startedAt: "2026-11-11T12:00:00.000Z", summary: "Entendendo o pedido" }],
  };

  test("uma linha de status so, anunciada uma vez, com os icones dos agentes que recebem pedidos fora da leitura", async () => {
    render(<Harness />);
    ask("Monte o jantar de sexta");
    await answer(1, { status: "running", trace: routing });

    const status = await screen.findByText("Escolhendo o agente...");
    const region = status.closest('[role="status"]') as HTMLElement;
    expect(screen.getAllByRole("status")).toEqual([region]);
    await waitFor(() => expect([...region.querySelectorAll("[aria-hidden] [data-icon]")].map((icon) => icon.getAttribute("data-icon")))
      .toEqual(expect.arrayContaining(["code", "search", "glasses"])));
    expect(region).toHaveTextContent(/^Escolhendo o agente\.\.\.$/);
    expect(region.querySelector('[data-icon="shield"]')).toBeNull();
  });

  test("decidido o agente, a linha volta ao passo do pedido", async () => {
    render(<Harness />);
    ask("Monte o jantar de sexta");
    await answer(1, {
      status: "running",
      trace: { ...routing, entries: [{ id: "r", kind: "routing", label: "Roteamento do pedido", status: "done", startedAt: routing.startedAt, summary: "Agente: Pesquisador" }] },
      steps: [{ id: "s1", agent: "agent", label: "Fazendo o pedido", status: "running" }],
    });

    expect(await screen.findByText("Fazendo o pedido…")).toBeInTheDocument();
    expect(screen.queryByText("Escolhendo o agente...")).not.toBeInTheDocument();
  });

  test("a opcao tocada nao passa pelo Roteador: a linha nao diz que ele esta escolhendo", async () => {
    const group = await askedByRouter();
    fireEvent.click(option("Pesquisar voos e hotéis", group));
    await accepted(2);

    expect(screen.queryByText("Escolhendo o agente...")).not.toBeInTheDocument();
  });
});

describe("a pergunta do Roteador", () => {
  test("mostra a pergunta com o Roteador no cabecalho, as opcoes com quem atende, o aviso de espera e o campo que convida a escrever", async () => {
    const group = await askedByRouter();

    const name = within(log()).getByText("Roteador");
    expect(name.parentElement?.querySelector("[data-icon]")).toHaveAttribute("data-icon", "router");
    expect(within(log()).getByText(QUESTION)).toBeInTheDocument();
    expect(optionsIn(group).map((button) => [button.textContent, button.querySelector("[data-icon]")?.getAttribute("data-icon")])).toEqual([
      ["Pesquisar voos e hotéisPesquisador", "search"],
      ["Conferir o roteiro prontoRoteirista", "plane"],
      ["Pôr as datas na agendaConversa", "conversation"],
    ]);
    expect(within(log()).getByText("aguardando resposta")).toBeInTheDocument();
    expect(field()).toHaveAttribute("placeholder", "Ou escreva do seu jeito");
    for (const button of optionsIn(group)) {
      expect(button).not.toHaveAttribute("aria-disabled");
      expect(button).not.toHaveAttribute("aria-pressed");
    }
  });

  test("tocar numa opcao a marca, desliga as outras e manda a resposta com a referencia da pergunta", async () => {
    const group = await askedByRouter();
    const conversation = await accepted(1);
    const chosen = option("Conferir o roteiro pronto", group);
    chosen.focus();

    fireEvent.click(chosen);

    expect(chosen).toHaveAttribute("aria-pressed", "true");
    // O foco fica onde o teclado estava.
    expect(chosen).toHaveFocus();
    for (const button of optionsIn(group)) expect(button).toHaveAttribute("aria-disabled", "true");
    expect(option("Pesquisar voos e hotéis", group)).toHaveAttribute("aria-pressed", "false");
    expect(within(log()).queryByText("aguardando resposta")).not.toBeInTheDocument();
    expect(field()).toHaveAttribute("placeholder", "Diga ou escreva o que precisa");

    await accepted(2);
    const first = bodies()[0];
    expect(bodies()[1]).toMatchObject({
      text: "Conferir o roteiro pronto", sessionId: conversation, answerTo: { runId: `run-${first?.clientMessageId}`, optionId: "2" },
    });
    await answer(2, { status: "completed", message: "O museu fecha às 17h.", agent: { id: "ag-gone", name: "Roteirista", icon: "plane" } });
    expect(await within(log()).findByText("O museu fecha às 17h.")).toBeInTheDocument();
    expect(option("Conferir o roteiro pronto", group)).toHaveAttribute("aria-pressed", "true");
  });

  test("dois toques seguidos mandam uma resposta so", async () => {
    const group = await askedByRouter();
    const chosen = option("Pesquisar voos e hotéis", group);

    act(() => {
      chosen.click();
      chosen.click();
      option("Pôr as datas na agenda", group).click();
    });

    await accepted(2);
    await answer(2, { status: "completed", message: "Achei três voos." });
    await within(log()).findByText("Achei três voos.");
    fireEvent.click(chosen);
    expect(posts()).toHaveLength(2);
  });

  test("escrever tambem responde: vai como mensagem comum e as opcoes ficam so como historico", async () => {
    const group = await askedByRouter();
    ask("Quero só o hotel");

    await accepted(2);
    expect(bodies()[1]).not.toHaveProperty("answerTo");
    for (const button of optionsIn(group)) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAttribute("aria-pressed", "false");
    }
    expect(within(log()).queryByText("aguardando resposta")).not.toBeInTheDocument();
  });

  test("escrita no modo modelo, a mensagem vai para outra conversa: a pergunta fica so como historico", async () => {
    const group = await askedByRouter();

    ask("/openai Quero só o hotel");
    await waitFor(() => expect(requests().size).toBe(2));
    const other = [...requests().keys()][1] as string;
    advanceTurn(api, other, { status: "completed", message: "Separei três hotéis." });

    expect(await within(log()).findByText("Separei três hotéis.")).toBeInTheDocument();
    expect(within(log()).queryByText("aguardando resposta")).not.toBeInTheDocument();
    for (const button of optionsIn(group)) expect(button).toHaveAttribute("aria-disabled", "true");
    expect(field()).not.toHaveAttribute("placeholder", "Ou escreva do seu jeito");
  });

  test("o texto de uma opcao que parece comando ou link vai como resposta a pergunta", async () => {
    render(<Harness />);
    ask("guarde isto");
    await answer(1, {
      ...question,
      options: [{ id: "1", text: "/modelo de planilha" }, { id: "2", text: "https://youtu.be/dQw4w9WgXcQ" }],
    });
    const group = await screen.findByRole("group", { name: "Escolha uma resposta" });

    fireEvent.click(option("/modelo de planilha", group));

    await accepted(2);
    expect(bodies()[1]).toMatchObject({ text: "/modelo de planilha", answerTo: { optionId: "1" } });
  });

  test("recarregada, a pergunta aberta segue aberta e a respondida mostra a opcao escolhida", async () => {
    setup({
      turns: [
        turn({ id: "t1", text: "Veja a viagem", message: QUESTION, options: OPTIONS }),
        turn({ id: "t2", text: "Pôr as datas na agenda", message: "Pronto." }),
        turn({ id: "t3", text: "E o resto?", status: "waiting", message: "Qual resto?", options: OPTIONS }),
      ],
    });
    render(<Harness pollMs={60_000} />);
    await act(async () => { await open(CHAT); });

    const [answered, waiting] = screen.getAllByRole("group", { name: "Escolha uma resposta" }) as [HTMLElement, HTMLElement];
    expect(option("Pôr as datas na agenda", answered)).toHaveAttribute("aria-pressed", "true");
    expect(option("Pesquisar voos e hotéis", answered)).toHaveAttribute("aria-pressed", "false");
    for (const button of optionsIn(answered)) expect(button).toHaveAttribute("aria-disabled", "true");
    for (const button of optionsIn(waiting)) expect(button).not.toHaveAttribute("aria-disabled");
    expect(within(log()).getAllByText("aguardando resposta")).toHaveLength(1);

    fireEvent.click(option("Pesquisar voos e hotéis", answered));
    fireEvent.click(option("Pesquisar voos e hotéis", waiting));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(bodies()[0]).toMatchObject({ sessionId: CHAT, answerTo: { runId: "run-t3", optionId: "1" } });
  });

  test("falhou o envio da opcao: as opcoes voltam e Tentar de novo manda a mesma resposta", async () => {
    const group = await askedByRouter();
    api.failNext("POST", "/api/requests", 503);

    fireEvent.click(option("Pesquisar voos e hotéis", group));

    const retry = await within(log()).findByRole("button", { name: "Tentar de novo" });
    for (const button of optionsIn(group)) expect(button).not.toHaveAttribute("aria-disabled");
    expect(within(log()).getByText("aguardando resposta")).toBeInTheDocument();

    fireEvent.click(retry);
    await accepted(3);
    expect(bodies()[2]).toMatchObject({ text: "Pesquisar voos e hotéis", answerTo: { optionId: "1" } });
    expect(option("Pesquisar voos e hotéis", group)).toHaveAttribute("aria-pressed", "true");
  });

  test("outra opcao depois da falha troca a tentativa, sem deixar a anterior na conversa", async () => {
    const group = await askedByRouter();
    api.failNext("POST", "/api/requests", 503);
    fireEvent.click(option("Pesquisar voos e hotéis", group));
    await within(log()).findByRole("button", { name: "Tentar de novo" });

    fireEvent.click(option("Pôr as datas na agenda", group));

    await accepted(3);
    expect(within(log()).queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
    expect(log().querySelectorAll('[data-role="user"]')).toHaveLength(2);
    expect(bodies()[2]).toMatchObject({ answerTo: { optionId: "3" } });
  });

  /** As opcoes aceitam o toque, a pergunta diz que espera e o campo convida a escrever. */
  function expectOpen(group: HTMLElement) {
    for (const button of optionsIn(group)) {
      expect(button).not.toHaveAttribute("aria-disabled");
      expect(button).not.toHaveAttribute("aria-pressed");
    }
    expect(within(log()).getByText("aguardando resposta")).toBeInTheDocument();
    expect(field()).toHaveAttribute("placeholder", "Ou escreva do seu jeito");
  }

  const retries = () => within(log()).findAllByRole("button", { name: "Tentar de novo" });

  test.each(["failed", "cancelled"] as const)("aceita a opcao e o turno terminou em %s: a pergunta segue aberta e Tentar de novo manda a mesma resposta", async (status) => {
    const group = await askedByRouter();
    fireEvent.click(option("Pesquisar voos e hotéis", group));
    await answer(2, { status, errorCode: status === "failed" ? "internal" : "cancelled" });

    const [retry] = await retries();
    expectOpen(group);

    fireEvent.click(retry as HTMLElement);
    await accepted(3);
    expect(bodies()[2]).toMatchObject({ text: "Pesquisar voos e hotéis", answerTo: bodies()[1]?.answerTo });
    await answer(3, { status: "completed", message: "Achei três voos." });
    await within(log()).findByText("Achei três voos.");
    expect(option("Pesquisar voos e hotéis", group)).toHaveAttribute("aria-pressed", "true");
    for (const button of optionsIn(group)) expect(button).toHaveAttribute("aria-disabled", "true");
  });

  test("a resposta escrita que falhou deixa a pergunta aberta: da para escrever ou tocar, e Tentar de novo segue mensagem comum", async () => {
    const group = await askedByRouter();
    ask("Quero só o hotel");
    await answer(2, { status: "failed", errorCode: "internal" });

    const [retry] = await retries();
    expectOpen(group);

    fireEvent.click(retry as HTMLElement);
    await accepted(3);
    expect(bodies()[2]).toMatchObject({ text: "Quero só o hotel" });
    expect(bodies()[2]).not.toHaveProperty("answerTo");
    await answer(3, { status: "failed", errorCode: "internal" });
    await retries();

    fireEvent.click(option("Pôr as datas na agenda", group));
    await accepted(4);
    expect(bodies()[3]).toMatchObject({ answerTo: { optionId: "3" } });
    expect(await within(log()).findByRole("button", { name: /^Pôr as datas na agenda/, pressed: true })).toBeInTheDocument();
  });

  test("duas falhas seguidas: a pergunta segue aberta e cada tentativa manda a referencia", async () => {
    const group = await askedByRouter();
    fireEvent.click(option("Pesquisar voos e hotéis", group));
    await answer(2, { status: "failed", errorCode: "internal" });
    fireEvent.click((await retries())[0] as HTMLElement);
    await answer(3, { status: "failed", errorCode: "internal" });

    await retries();
    expectOpen(group);
    fireEvent.click((await retries())[0] as HTMLElement);
    await accepted(4);
    expect(bodies()[3]).toMatchObject({ answerTo: bodies()[1]?.answerTo });
  });

  test("respondida com sucesso, a pergunta nao reabre quando um turno depois falha", async () => {
    const group = await askedByRouter();
    fireEvent.click(option("Pesquisar voos e hotéis", group));
    await answer(2, { status: "completed", message: "Achei três voos." });
    await within(log()).findByText("Achei três voos.");
    ask("e o hotel?");
    await answer(3, { status: "failed", errorCode: "internal" });
    await retries();

    expect(option("Pesquisar voos e hotéis", group)).toHaveAttribute("aria-pressed", "true");
    for (const button of optionsIn(group)) expect(button).toHaveAttribute("aria-disabled", "true");
    expect(within(log()).queryByText("aguardando resposta")).not.toBeInTheDocument();
  });

  test("reaberta a conversa depois da falha, a pergunta segue aberta e Tentar de novo manda a referencia", async () => {
    setup({
      turns: [
        turn({ id: "t1", text: "Veja a viagem", message: QUESTION, options: OPTIONS }),
        turn({ id: "t2", text: "Pôr as datas na agenda", status: "failed", errorCode: "internal", answerTo: { runId: "run-t1", optionId: "3" } }),
      ],
    });
    render(<Harness pollMs={60_000} />);
    await act(async () => { await open(CHAT); });

    const group = screen.getByRole("group", { name: "Escolha uma resposta" });
    expectOpen(group);
    fireEvent.click((await retries())[0] as HTMLElement);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(bodies()[0]).toMatchObject({ sessionId: CHAT, text: "Pôr as datas na agenda", answerTo: { runId: "run-t1", optionId: "3" } });
  });

  test("a pergunta ja respondida em outro lugar: o chat diz, rele a conversa e mostra o que foi escolhido", async () => {
    await askedByRouter();
    const conversation = await accepted(1);
    // Outro aparelho respondeu: a pergunta fechou e a conversa tem mais um turno.
    const asked = `${bodies()[0]?.clientMessageId}`;
    advanceRequest(api, conversation, {
      turns: [
        turn({ id: asked, text: "Veja a viagem para Recife", message: QUESTION, options: OPTIONS }),
        turn({ id: "outro", text: "Pôr as datas na agenda", message: "Pronto." }),
      ],
      turnId: "outro", status: "completed", message: "Pronto.", options: undefined,
    });

    fireEvent.click(option("Pesquisar voos e hotéis"));

    expect(await within(log()).findByText("Essa pergunta já foi respondida.")).toBeInTheDocument();
    expect(option("Pôr as datas na agenda")).toHaveAttribute("aria-pressed", "true");
    expect(option("Pesquisar voos e hotéis")).toHaveAttribute("aria-pressed", "false");
    expect(within(log()).queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });

  test("a pergunta que nao e desta conversa: o chat diz e deixa escrever", async () => {
    const group = await askedByRouter();
    api.failNext("POST", "/api/requests", 404);

    fireEvent.click(option("Pesquisar voos e hotéis", group));

    expect(await within(log()).findByText("Não achei essa pergunta nesta conversa. Escreva a resposta.")).toBeInTheDocument();
    expect(within(log()).queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  });

  test("a pergunta de um agente, sem opcoes, segue como texto", async () => {
    render(<Harness />);
    ask("marque um horário");
    await answer(1, { status: "waiting", message: "Para que dia?", agent: RESEARCHER });

    expect(await within(log()).findByText("Para que dia?")).toBeInTheDocument();
    expect(within(log()).getByText("Pesquisador")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Escolha uma resposta" })).not.toBeInTheDocument();
    expect(within(log()).queryByText("aguardando resposta")).not.toBeInTheDocument();
    expect(field()).toHaveAttribute("placeholder", "Diga ou escreva o que precisa");
  });
});
