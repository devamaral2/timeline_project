import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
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
    // Cada coluna é só o desenho e a contagem (o nome vai no rótulo); a primeira é a aberta e não há coluna "Todos".
    expect(typeTabs()).toEqual(["Nota, 2", "Refeição, 1"]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["2", "1"]);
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

  test("o tipo não é ficha do menu (a faixa é o seletor); uma ficha de tag tira a coluna que ficou sem artefato e a aberta cai na primeira", async () => {
    const menu = renderWithMenu();
    const group = (name: string) => within(menu.getByRole("group", { name }));
    await menu.findByRole("group", { name: "Tag" });
    expect(menu.queryByRole("group", { name: "Tipo" })).not.toBeInTheDocument();

    fireEvent.click(typeTab("Refeição"));
    expect(typeTab("Refeição")).toHaveAttribute("aria-selected", "true");
    // Só a nota "Livros para ler" tem #leitura: a coluna das refeições some e a aberta passa a ser a das notas.
    fireEvent.click(group("Tag").getByRole("button", { name: "#leitura" }));

    await waitFor(() => expect(typeTabs()).toEqual(["Nota, 1"]));
    expect(typeTab("Nota")).toHaveAttribute("aria-selected", "true");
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
    expect(typeTabs()).toEqual(["Nota, 1", "Notícias, 1", "Resumo de e-mail, 1", "Transcrição, 1"]);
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
