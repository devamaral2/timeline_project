import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";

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
/** A coluna do tipo na faixa de glifos ("Nota, 2"): o nome só vai no rótulo. */
const typeTab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name},`) });
const typeTabs = () => screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"));
/** A faixa leva todos os tipos; estas sao as colunas com artefato, e Salvos, que vem sempre. */
const filledTabs = () => typeTabs().filter((label) => label?.startsWith("Salvos,") || !label?.endsWith(", 0"));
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

describe("lista por tipo", () => {
  test("o topo é o de Tarefas (só a contagem) e a faixa tem uma coluna por tipo, sem as cópias derivadas", async () => {
    renderScreen();

    expect(await screen.findByRole("heading", { level: 1, name: "3 artefatos" })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    // Cada coluna é só o desenho e a contagem (o nome vai no rótulo); Salvos vem antes dos tipos, a primeira com artefatos é a aberta e não há coluna "Todos".
    expect(filledTabs()).toEqual(["Salvos, 0", "Nota, 2", "Refeição, 1"]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent).slice(0, 2)).toEqual(["0", "2"]);
    expect(typeTab("Nota")).toHaveAttribute("aria-selected", "true");
    expect(within(list()).queryAllByRole("heading", { level: 2 })).toHaveLength(0);
    expect(listedIds()).toEqual(["art-hoje", "art-velho"]);
    fireEvent.click(typeTab("Refeição"));
    expect(listedIds()).toEqual(["art-ontem"]);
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

    fireEvent.click(typeTab("Refeição"));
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
    await waitFor(() => expect(listedIds()).toEqual(["art-hoje", "art-velho"]));
  });

  test("o tipo não é ficha do menu (a faixa é o seletor); uma ficha de tag zera a coluna que ficou sem artefato, que continua aberta", async () => {
    const menu = renderWithMenu();
    const group = (name: string) => within(menu.getByRole("group", { name }));
    await menu.findByRole("group", { name: "Tag" });
    expect(menu.queryByRole("group", { name: "Tipo" })).not.toBeInTheDocument();

    fireEvent.click(typeTab("Refeição"));
    expect(typeTab("Refeição")).toHaveAttribute("aria-selected", "true");
    // Só a nota "Livros para ler" tem #leitura: a coluna das refeições fica com zero, aberta e com o texto de vazio.
    fireEvent.click(group("Tag").getByRole("button", { name: "#leitura" }));

    await waitFor(() => expect(filledTabs()).toEqual(["Salvos, 0", "Nota, 1"]));
    expect(typeTab("Refeição")).toHaveAttribute("aria-label", "Refeição, 0");
    expect(typeTab("Refeição")).toHaveAttribute("aria-selected", "true");
    expect(within(screen.getByRole("tabpanel")).getByText("Nenhum artefato aqui.")).toBeInTheDocument();
    fireEvent.click(typeTab("Nota"));
    expect(listedIds()).toEqual(["art-velho"]);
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

    // Os quatro tipos de texto têm cada um a sua coluna e o seu painel.
    expect(filledTabs()).toEqual(["Salvos, 0", "Nota, 1", "Notícias, 1", "Resumo de e-mail, 1", "Transcrição, 1"]);
    for (const [title, type, start, id] of [
      ["Notícias da manhã", "Notícias", "Manchetes", "art-noticias"],
      ["Resumo da caixa de entrada", "Resumo de e-mail", "A fatura vence amanhã.", "art-email"],
      ["Aula de jardinagem", "Transcrição", "00:00 Como podar roseiras", "art-video"],
    ] as const) {
      fireEvent.click(typeTab(type));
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

  test("Salvos é a primeira coluna, abre quando há algo salvo e lista do salvo mais recente para o mais antigo; o artefato também está no painel do tipo", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    expect(filledTabs()).toEqual(["Salvos, 2", "Nota, 2", "Refeição, 1"]);
    expect(typeTab("Salvos")).toHaveAttribute("aria-selected", "true");
    expect(listedIds()).toEqual(["a-refeicao", "a-nota"]);

    fireEvent.click(typeTab("Nota"));
    expect(listedIds()).toEqual(["a-nota", "a-solta"]);
    // No painel do tipo o artefato salvo traz a marca; o solto, não.
    const saved = within(within(list()).getByRole("link", { name: "Lista de compras" }).closest("li") as HTMLElement);
    const loose = within(within(list()).getByRole("link", { name: "Livros para ler" }).closest("li") as HTMLElement);
    expect(saved.getByRole("img", { name: "Salvo" })).toBeInTheDocument();
    expect(loose.queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument();
  });

  test("a faixa tem todos os tipos, tambem os sem artefato, na ordem dos tipos, e Salvos aparece mesmo vazia, com o texto de vazio", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    expect(typeTabs()).toEqual([
      "Salvos, 0", "Nota, 2", "Notícias, 0", "Resumo de e-mail, 0", "Resumo de WhatsApp, 0", "Transcrição, 0", "Refeição, 1", "Sono, 0",
      "Treino, 0", "Caminhada ou corrida, 0", "Esteira, 0", "Treino livre, 0", "Exercício, 0", "Skill, 0", "Agente, 0", "Roteador, 0",
    ]);
    // Sem nada salvo, a tela abre no primeiro tipo; Salvos está a um toque.
    expect(typeTab("Nota")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(typeTab("Salvos"));
    expect(within(list()).getByText("Nada salvo ainda.")).toBeInTheDocument();
    expect(within(list()).queryAllByRole("link")).toHaveLength(0);
  });

  test("a faixa mede as colunas pelo conteúdo (sizing content), sem largura igual", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    expect(screen.getByRole("tablist")).toHaveAttribute("data-sizing", "content");
  });

  test("deslizar uma linha do tipo para a direita guarda em Salvos: o glifo é Salvar, a gravação parte ao soltar, Salvos conta e a linha fica onde está", async () => {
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
    await waitFor(() => expect(typeTab("Salvos")).toHaveAttribute("aria-label", "Salvos, 1"), { timeout: 3000 });
    // A linha continua no painel do tipo, agora com a marca de salvo.
    await waitFor(() => expect(within(within(list()).getByRole("link", { name: "Livros para ler" }).closest("li") as HTMLElement).getByRole("img", { name: "Salvo" })).toBeInTheDocument(), { timeout: 3000 });
    fireEvent.click(typeTab("Salvos"));
    await waitFor(() => expect(listedIds()).toEqual(["art-velho"]), { timeout: 3000 });
  });

  test("em Salvos o mesmo gesto tira o artefato de lá: o glifo é Tirar de Salvos, a linha sai e o artefato segue no painel do tipo", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });

    drag(sliderOf("Almoço"), FAR);
    await waitFor(() => expect(puts()).toHaveLength(1), { timeout: 3000 });
    expect(puts()[0]).toMatchObject({ pathname: "/api/artifacts/a-refeicao/bookmark", body: { bookmarked: false } });

    await waitFor(() => expect(within(list()).queryByRole("link", { name: "Almoço" })).not.toBeInTheDocument(), { timeout: 3000 });
    expect(typeTab("Salvos")).toHaveAttribute("aria-label", "Salvos, 1");
    fireEvent.click(typeTab("Refeição"));
    await waitFor(() => expect(listedIds()).toEqual(["a-refeicao"]), { timeout: 3000 });
  });

  test("tirar o último artefato de Salvos deixa o painel com o texto de vazio, sem sumir a coluna", async () => {
    install({ artifacts: [artifactFixture({ id: "a-unico", name: "Único", updatedAt: daysAgo(0), bookmarkedAt: "2026-12-12T10:00:00.000Z" })] });
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "1 artefato" });

    drag(sliderOf("Único"), FAR);

    expect(await within(list()).findByText("Nada salvo ainda.", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(filledTabs()).toEqual(["Salvos, 0", "Nota, 1"]);
  });

  test("se a gravação falha o artefato volta ao que era e a tela avisa", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    api.failNext("PUT", "/api/artifacts/art-velho/bookmark", 500);

    drag(sliderOf("Livros para ler"), FAR);

    expect(await screen.findByRole("alert", undefined, { timeout: 3000 })).toHaveTextContent("Não foi possível guardar a mudança em Salvos.");
    expect(typeTab("Salvos")).toHaveAttribute("aria-label", "Salvos, 0");
    expect(within(within(list()).getByRole("link", { name: "Livros para ler" }).closest("li") as HTMLElement).queryByRole("img", { name: "Salvo" })).not.toBeInTheDocument();
  });

  test("nada na lista apaga: nem botão, nem parada do gesto; o gesto só tem Salvar e Tirar de Salvos", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    const everyPanel = async () => {
      for (const name of ["Salvos", "Nota", "Refeição"]) {
        fireEvent.click(typeTab(name));
        expect(screen.queryByRole("button", { name: /excluir|apagar|remover|delete/i })).not.toBeInTheDocument();
      }
    };
    await everyPanel();

    const slider = sliderOf("Almoço");
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointermove", 240);
    pointer(slider, "pointermove", 200 + FAR);
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("aria-label")).filter((label) => /Salvar|Salvos|Excluir|Apagar|Cancelar/.test(label ?? ""))).toEqual(["Tirar de Salvos"]);
    pointer(slider, "pointerup", 80);
  });

  test("o meio da lista é da linha e a faixa rola de lado: arrastar ali não troca de painel, e a borda da tela troca", async () => {
    install(savedSeed());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "3 artefatos" });
    expect(typeTab("Salvos")).toHaveAttribute("aria-selected", "true");

    // O meio da lista, com o dedo: a linha desliza e o painel não muda.
    const slider = sliderOf("Almoço");
    const touch = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) => {
      const gesture = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 });
      Object.defineProperty(gesture, "pointerType", { value: "touch" });
      fireEvent(target, gesture);
    };
    touch(slider, "pointerdown", 400);
    touch(slider, "pointermove", 380);
    touch(slider, "pointermove", 300);
    touch(slider, "pointerup", 300);
    expect(typeTab("Salvos")).toHaveAttribute("aria-selected", "true");
    expect(puts()).toHaveLength(0);

    // A faixa passa da tela com todos os tipos: o dedo a rola de lado, e o painel não muda.
    const strip = typeTab("Salvos");
    touch(strip, "pointerdown", 700);
    touch(strip, "pointermove", 600);
    touch(strip, "pointermove", 300);
    touch(strip, "pointerup", 300);
    expect(typeTab("Salvos")).toHaveAttribute("aria-selected", "true");

    // A borda da tela troca de painel, mesmo em cima de uma linha (a janela do jsdom tem 1024 de largura).
    touch(slider, "pointerdown", 1015);
    touch(slider, "pointermove", 900);
    touch(slider, "pointermove", 500);
    touch(slider, "pointerup", 500);
    await waitFor(() => expect(typeTab("Nota")).toHaveAttribute("aria-selected", "true"), { timeout: 3000 });
  });
});
