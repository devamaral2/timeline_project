import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { requestAgendaRefresh } from "@/components/agenda/agenda-refresh";
import { SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { motion } from "@repo/theme";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { NotesScreen } = await import("./NotesScreen");
const { SectionMenu } = await import("@/components/shell/section-menu");

type Seed = Parameters<typeof createFakeApi>[0]["seed"];

let api: FakeApi;

function install(seed: Seed = {}) {
  api = createFakeApi({ areas: [artifactsArea], seed });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const FOOD = {
  description: "Arroz e feijão",
  items: [],
  totals: { totalCaloriesKcal: 420, totalProteinGrams: 30, totalCarbohydrateGrams: 40, totalFatGrams: 10, totalFiberGrams: 4 },
  generation: { status: "completed" },
};
/** Um instante de `daysAgo` dias atrás, ao meio-dia local, para cair na seção certa sem depender da hora do teste. */
function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(12, 0, 0, 0);
  return date.toISOString();
}

function seeded(): Seed {
  return {
    artifacts: [
      artifactFixture({ id: "art-velho", name: "Livros para ler", data: { body: "Torto arado." }, tags: ["leitura"], updatedAt: daysAgo(20) }),
      artifactFixture({ id: "art-hoje", name: "Lista de compras", data: { body: "Comprar leite" }, tags: ["casa"], updatedAt: daysAgo(0) }),
      artifactFixture({ id: "art-ontem", name: "Almoço", type: "food", data: FOOD, tags: ["casa"], updatedAt: daysAgo(1) }),
      artifactFixture({ id: "art-derivado", name: "Arroz (cópia)", type: "food", data: FOOD, derived: true, updatedAt: daysAgo(0) }),
    ],
  };
}

const list = () => screen.getByRole("region", { name: "Lista de artefatos" });
const listedIds = () => within(list()).getAllByRole("link").map((link) => link.getAttribute("href")?.split("/").pop() ?? "");
/** O artefato da linha: o link do titulo (o projeto nao e link). */
const rowOf = (name: string) => within(within(list()).getByRole("link", { name }).closest("li") as HTMLElement);
const lastQuery = () => api.calls.at(-1)?.query ?? {};

function renderScreen() {
  return render(<NotesScreen userId="user-1" />);
}

/** A tela com o menu da barra aberto: a busca e as fichas moram nele, como em Tarefas. */
function renderWithMenu() {
  render(
    <>
      <NotesScreen userId="user-1" />
      <SectionMenu id="menu-artefatos" section="notes" title="Artefatos" open onClose={() => {}} />
    </>,
  );
  return within(screen.getByRole("region", { name: "Opções de artefatos" }));
}

beforeEach(() => {
  net.authedFetch.mockReset();
  install(seeded());
});

describe("lista corrida", () => {
  test("o topo é o de Tarefas (só a contagem) e a lista é uma só, de todos os tipos, do mais recente ao mais antigo, sem as cópias derivadas", async () => {
    renderScreen();

    expect(await screen.findByRole("heading", { level: 1, name: "3 artefatos" })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    // Sem faixa de tipos nem Salvos, sem titulo de dia ou de data: a lista corrida.
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(within(list()).queryAllByRole("heading")).toHaveLength(0);
    expect(within(list()).getAllByRole("list")).toHaveLength(1);
    expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]);
    expect(screen.queryByText("Arroz (cópia)")).not.toBeInTheDocument();
    expect(api.calls[0]).toMatchObject({ method: "GET", pathname: "/api/artifacts" });
  });

  test("a linha não tem prévia nem seta: o título é o único caminho para o detalhe", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    expect(within(list()).queryAllByRole("button")).toHaveLength(0);
  });

  test("cada item mostra o título, o nome do tipo com a cápsula, o projeto, o quando, as tags e a descrição, e leva ao detalhe", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: /^\d+ artefatos?$/ });

    const link = within(list()).getByRole("link", { name: "Almoço" });
    const row = link.closest("li") as HTMLElement;
    expect(link).toHaveAttribute("href", "/user-1/notas/art-ontem");
    // O nome do tipo está escrito ao lado da cápsula, que só desenha (o leitor de tela ouve o nome uma vez).
    expect(within(row).getByText("Refeição")).toBeInTheDocument();
    expect(within(row).queryByRole("img", { name: "Refeição" })).not.toBeInTheDocument();
    expect(row.querySelector("[aria-hidden='true'] [role='img']")).not.toBeNull();
    expect(within(row).getByText("420 kcal")).toBeInTheDocument();
    expect(within(row).getByText("#casa")).toBeInTheDocument();
    expect(within(row).getByText("diario")).toBeInTheDocument();
    expect(row.querySelector("[data-project-glyph='wave']")).not.toBeNull();
  });

  test("as tags que não cabem viram +N", async () => {
    install({
      artifacts: [artifactFixture({ id: "a", name: "Muitas tags", tags: ["a", "b", "c", "d"], updatedAt: daysAgo(0) })],
    });
    renderScreen();

    await screen.findByRole("heading", { level: 1, name: /^\d+ artefatos?$/ });
    expect(within(list()).getByText("+1")).toBeInTheDocument();
  });
});

describe("busca e filtros no menu da barra", () => {
  test("a busca mora no menu, vai como q e busca no nome e no corpo", async () => {
    const menu = renderWithMenu();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    fireEvent.change(menu.getByRole("searchbox", { name: "Buscar nos artefatos" }), { target: { value: "leite" } });

    await waitFor(() => expect(lastQuery()).toEqual({ q: "leite" }));
    await waitFor(() => expect(listedIds()).toEqual(["art-hoje"]));
  });

  test("sem resultado, o vazio oferece Limpar filtros, que desfaz a busca", async () => {
    const menu = renderWithMenu();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    fireEvent.change(menu.getByRole("searchbox", { name: "Buscar nos artefatos" }), { target: { value: "zzz" } });

    expect(await screen.findByRole("heading", { name: "Nenhum artefato encontrado" })).toBeInTheDocument();
    fireEvent.click(within(list()).getByRole("button", { name: "Limpar filtros" }));

    await waitFor(() => expect(lastQuery()).toEqual({}));
    expect(menu.getByRole("searchbox", { name: "Buscar nos artefatos" })).toHaveValue("");
    await waitFor(() => expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]));
  });

  test("o tipo ainda não é ficha do menu; uma ficha de tag estreita a lista corrida", async () => {
    const menu = renderWithMenu();
    const group = (name: string) => within(menu.getByRole("group", { name }));
    await menu.findByRole("group", { name: "Tag" });
    expect(menu.queryByRole("group", { name: "Tipo" })).not.toBeInTheDocument();

    fireEvent.click(group("Tag").getByRole("button", { name: "#casa" }));
    await waitFor(() => expect(listedIds()).toEqual(["art-hoje", "art-ontem"]));
  });
});

describe("estados", () => {
  test("mostra o carregamento enquanto a lista não chega", () => {
    net.authedFetch.mockReturnValue(new Promise(() => {}));
    renderScreen();

    expect(screen.getByRole("status")).toHaveTextContent("Carregando artefatos…");
  });

  test("oferece tentar de novo quando a leitura falha", async () => {
    api.failNext("GET", "/api/artifacts", 500);
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar os artefatos.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

    expect(await screen.findByRole("heading", { level: 1, name: /^\d+ artefatos?$/ })).toBeInTheDocument();
  });

  test("convida a criar a primeira nota quando o usuário não tem nenhuma", async () => {
    install({});
    renderScreen();

    expect(await screen.findByRole("heading", { name: "Nenhum artefato ainda" })).toBeInTheDocument();
  });

  test("uma cópia derivada sozinha não conta como nota: a lista continua vazia", async () => {
    install({ artifacts: [artifactFixture({ id: "art-copia", name: "Cópia", type: "food", data: FOOD, derived: true })] });
    renderScreen();

    expect(await screen.findByRole("heading", { name: "Nenhum artefato ainda" })).toBeInTheDocument();
  });
});

describe("notícias, resumo de e-mail e transcrição", () => {
  const freeText = (): Seed => ({
    artifacts: [
      artifactFixture({ id: "art-nota", name: "Lista de compras", data: { body: "Comprar leite" }, updatedAt: daysAgo(0) }),
      artifactFixture({ id: "art-noticias", name: "Notícias da manhã", type: "news", data: { body: "# Manchetes\n\n- Chuva no fim de semana" }, tags: ["leitura"], updatedAt: daysAgo(0) }),
      artifactFixture({ id: "art-email", name: "Resumo da caixa de entrada", type: "email_summary", data: { body: "A fatura vence amanhã." }, updatedAt: daysAgo(0) }),
      artifactFixture({ id: "art-video", name: "Aula de jardinagem", type: "youtube_transcript", data: { body: "00:00 Como podar roseiras" }, updatedAt: daysAgo(0) }),
    ],
  });

  test("cada tipo escreve o nome, mostra o começo do conteúdo e leva ao detalhe", async () => {
    install(freeText());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: /^\d+ artefatos?$/ });

    for (const [title, type, start, id] of [
      ["Notícias da manhã", "Notícias", "Manchetes", "art-noticias"],
      ["Resumo da caixa de entrada", "Resumo de e-mail", "A fatura vence amanhã.", "art-email"],
      ["Aula de jardinagem", "Transcrição", "00:00 Como podar roseiras", "art-video"],
    ] as const) {
      const link = within(list()).getByRole("link", { name: title });
      const row = within(link.closest("li") as HTMLElement);
      expect(row.getByText(type)).toBeInTheDocument();
      expect(row.getByText(start)).toBeInTheDocument();
      expect(link).toHaveAttribute("href", `/user-1/notas/${id}`);
    }
  });
});

describe("Salvos", () => {
  const savedSeed = (): Seed => ({
    artifacts: [
      artifactFixture({ id: "a-nota", name: "Lista de compras", data: { body: "Comprar leite" }, updatedAt: daysAgo(0), bookmarkedAt: "2026-12-10T10:00:00.000Z" }),
      artifactFixture({ id: "a-refeicao", name: "Almoço", type: "food", data: FOOD, updatedAt: daysAgo(1), bookmarkedAt: "2026-12-12T10:00:00.000Z" }),
      artifactFixture({ id: "a-solta", name: "Livros para ler", data: { body: "Torto arado." }, updatedAt: daysAgo(3) }),
    ],
  });
  const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
    fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }));
  /** O elemento que desliza da linha: o último filho do corpo, depois das paradas. */
  const sliderOf = (name: string) => (within(list()).getByRole("link", { name }).closest("li") as HTMLElement).firstElementChild?.lastElementChild as HTMLElement;
  const drag = (target: Element, dx: number) => {
    pointer(target, "pointerdown", 200);
    pointer(target, "pointermove", 200 + dx / 2);
    pointer(target, "pointermove", 200 + dx);
    pointer(target, "pointerup", 200 + dx);
  };
  const FAR = SWIPE_STOP_PX + 40;
  const puts = () => api.calls.filter((call) => call.method === "PUT");

  test("o artefato salvo traz a marca na lista corrida; o solto, não", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    expect(listedIds()).toEqual(["a-nota", "a-refeicao", "a-solta"]);
    expect(rowOf("Lista de compras").getByRole("img", { name: "Salvo" })).toBeInTheDocument();
    expect(rowOf("Almoço").getByRole("img", { name: "Salvo" })).toBeInTheDocument();
    expect(rowOf("Livros para ler").queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument();
  });

  test("deslizar uma linha para a direita guarda em Salvos: o glifo é Salvar, a gravação parte ao soltar e a linha fica onde está, com a marca", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    const slider = sliderOf("Livros para ler");
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointermove", 240);
    expect(screen.getByRole("img", { name: "Salvar" })).toHaveAttribute("data-armed", "false");
    pointer(slider, "pointermove", 200 + FAR);
    expect(screen.getByRole("img", { name: "Salvar" })).toHaveAttribute("data-armed", "true");
    pointer(slider, "pointerup", 200 + FAR);

    await waitFor(() => expect(puts()).toHaveLength(1), { timeout: 3000 });
    expect(puts()[0]).toMatchObject({ pathname: "/api/artifacts/art-velho/bookmark", body: { bookmarked: true } });
    await waitFor(() => expect(rowOf("Livros para ler").getByRole("img", { name: "Salvo" })).toBeInTheDocument(), { timeout: 3000 });
    expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]);
  });

  test("no artefato salvo o mesmo gesto o tira de Salvos: o glifo é Tirar de Salvos e a linha continua na lista, sem a marca", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    drag(sliderOf("Almoço"), FAR);
    await waitFor(() => expect(puts()).toHaveLength(1), { timeout: 3000 });
    expect(puts()[0]).toMatchObject({ pathname: "/api/artifacts/a-refeicao/bookmark", body: { bookmarked: false } });
    await waitFor(() => expect(rowOf("Almoço").queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument(), { timeout: 3000 });
    expect(listedIds()).toEqual(["a-nota", "a-refeicao", "a-solta"]);
  });

  test("se a gravação falha o artefato volta ao que era e a tela avisa", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    api.failNext("PUT", "/api/artifacts/art-velho/bookmark", 500);

    drag(sliderOf("Livros para ler"), FAR);

    expect(await screen.findByRole("alert", undefined, { timeout: 3000 })).toHaveTextContent("Não foi possível guardar a mudança em Salvos.");
    expect(rowOf("Livros para ler").queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument();
  });

  test("a recusa que chega antes da animacao fechar nao deixa o fim do gesto salvar o artefato", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    api.failNext("PUT", "/api/artifacts/art-velho/bookmark", 500);

    // A recusa chega antes da animacao assentar, mas a tela so a desenha depois (a maquina ocupada): o relogio do gesto dispara
    // entre as duas coisas. Os tempos sao controlados para a ordem nao depender da carga.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      drag(sliderOf("Livros para ler"), FAR);
      for (let turn = 0; turn < 30; turn++) await Promise.resolve();
      vi.advanceTimersByTime(motion.swipeConfirm + 1);
    } finally {
      vi.useRealTimers();
    }

    expect(await screen.findByRole("alert", undefined, { timeout: 3000 })).toHaveTextContent("Não foi possível guardar a mudança em Salvos.");
    await waitFor(() => expect(rowOf("Livros para ler").queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument());
  });

  test("o aviso de Salvos que nao gravou fica mesmo que uma releitura da lista de certo; o proximo gesto o tira", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    api.failNext("PUT", "/api/artifacts/art-velho/bookmark", 500);
    drag(sliderOf("Livros para ler"), FAR);
    expect(await screen.findByRole("alert", undefined, { timeout: 3000 })).toHaveTextContent("Não foi possível guardar a mudança em Salvos.");

    const reads = api.calls.filter((call) => call.method === "GET").length;
    act(() => requestAgendaRefresh());
    await waitFor(() => expect(api.calls.filter((call) => call.method === "GET").length).toBe(reads + 1));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "3 artefatos" })).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível guardar a mudança em Salvos.");

    drag(sliderOf("Livros para ler"), FAR);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument(), { timeout: 3000 });
  });

  test("nada na lista apaga: nem botão, nem parada do gesto; o gesto só tem Salvar e Tirar de Salvos", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    expect(screen.queryByRole("button", { name: /excluir|apagar|remover|delete/i })).not.toBeInTheDocument();

    const slider = sliderOf("Almoço");
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointermove", 240);
    pointer(slider, "pointermove", 200 + FAR);
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("aria-label")).filter((label) => /Salvar|Salvos|Excluir|Apagar|Cancelar/.test(label ?? ""))).toEqual(["Tirar de Salvos"]);
    pointer(slider, "pointerup", 80);
  });
});
