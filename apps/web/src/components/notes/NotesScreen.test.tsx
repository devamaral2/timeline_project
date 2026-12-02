import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { type StoredArtifact, artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";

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
const SLEEP = { trackedSleepTime: 420, score: 80 };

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
const searchbox = () => screen.getByRole("searchbox", { name: "Buscar nos artefatos" });
const lastQuery = () => api.calls.at(-1)?.query ?? {};
const chip = (name: RegExp | string) => within(screen.getByRole("group", { name: "Filtrar por tipo" })).getByRole("button", { name });

function renderScreen() {
  return render(<NotesScreen userId="user-1" />);
}

beforeEach(() => {
  net.authedFetch.mockReset();
  install(seeded());
});

describe("lista por recência", () => {
  test("agrupa em Hoje, Ontem e Anteriores, sem as cópias derivadas, e mostra o título com a contagem", async () => {
    renderScreen();

    expect(await screen.findByRole("heading", { level: 1, name: "Artefatos" })).toBeInTheDocument();
    expect(screen.getByText("3 de 3 artefatos")).toBeInTheDocument();
    expect(within(list()).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Hoje1",
      "Ontem1",
      "Anteriores1",
    ]);
    expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]);
    expect(screen.queryByText("Arroz (cópia)")).not.toBeInTheDocument();
    expect(api.calls[0]).toMatchObject({ method: "GET", pathname: "/api/artifacts" });
  });

  test("cada item mostra a cápsula do tipo, o título, o apoio, as tags e o projeto, e leva ao detalhe", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });

    const link = within(list()).getByRole("link", { name: "Almoço" });
    const row = link.closest("li") as HTMLElement;
    expect(link).toHaveAttribute("href", "/user-1/notas/art-ontem");
    expect(within(row).getByRole("img", { name: "Refeição" })).toBeInTheDocument();
    expect(within(row).getByText("420 kcal")).toBeInTheDocument();
    expect(within(row).getByText("#casa")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "diario" })).toHaveTextContent("D");
  });

  test("as tags que não cabem viram +N", async () => {
    install({
      artifacts: [artifactFixture({ id: "a", name: "Muitas tags", tags: ["a", "b", "c", "d"], updatedAt: daysAgo(0) })],
    });
    renderScreen();

    await screen.findByRole("heading", { level: 1, name: "Artefatos" });
    expect(within(list()).getByText("+1")).toBeInTheDocument();
  });
});

describe("busca e filtro por tipo", () => {
  test("a busca fica na tela, vai como q e busca no nome e no corpo", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });

    fireEvent.change(searchbox(), { target: { value: "leite" } });

    await waitFor(() => expect(lastQuery()).toEqual({ q: "leite" }));
    await waitFor(() => expect(listedIds()).toEqual(["art-hoje"]));
  });

  test("a cápsula do tipo filtra a lista e a barra diz o que está filtrando", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });

    fireEvent.click(chip(/^Refeição/));

    expect(listedIds()).toEqual(["art-ontem"]);
    expect(screen.getByText(/Filtrando tipo:/)).toHaveTextContent("Filtrando tipo: Refeição");
    expect(chip(/^Refeição/)).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Remover" }));

    expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]);
    expect(screen.queryByText(/Filtrando tipo:/)).not.toBeInTheDocument();
  });

  test("Limpar desfaz busca e tipo; sem resultado, o vazio oferece Limpar filtros", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });
    fireEvent.change(searchbox(), { target: { value: "zzz" } });

    expect(await screen.findByRole("heading", { name: "Nenhum artefato encontrado" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));

    await waitFor(() => expect(lastQuery()).toEqual({}));
    expect(searchbox()).toHaveValue("");
    expect(listedIds()).toEqual(["art-hoje", "art-ontem", "art-velho"]);
  });

  test("o menu da barra continua publicando as fichas, e a de Tipo usa o mesmo estado", async () => {
    render(
      <>
        <NotesScreen userId="user-1" />
        <SectionMenu id="menu-artefatos" section="notes" title="Artefatos" open onClose={() => {}} />
      </>,
    );
    const menu = within(await screen.findByRole("region", { name: "Opções de artefatos" }));
    const group = (name: string) => within(menu.getByRole("group", { name }));
    await menu.findByRole("group", { name: "Tipo" });

    expect(group("Tipo").getAllByRole("button").map((button) => button.textContent)).toEqual(["Nota", "Refeição"]);
    fireEvent.click(group("Tipo").getByRole("button", { name: "Refeição" }));

    await waitFor(() => expect(listedIds()).toEqual(["art-ontem"]));
    expect(chip(/^Refeição/)).toHaveAttribute("aria-pressed", "true");
  });
});

describe("gaveta de leitura rápida", () => {
  test("o chevron abre a prévia da refeição sem navegar, e Escape fecha devolvendo o foco", async () => {
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });

    const expand = within(list()).getByRole("button", { name: "Prévia de “Almoço”" });
    fireEvent.click(expand);

    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(within(list()).getByText(/Prot 30 g/)).toBeInTheDocument();
    expect(within(list()).getByText(/Gord 10 g/)).toBeInTheDocument();
    expect(within(list()).getByText("Arroz e feijão")).toBeInTheDocument();

    fireEvent.keyDown(expand.closest("[data-expanded]") as HTMLElement, { key: "Escape" });

    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand).toHaveFocus();
    expect(within(list()).queryByText(/Prot 30 g/)).not.toBeInTheDocument();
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

    expect(await screen.findByRole("heading", { level: 1, name: "Artefatos" })).toBeInTheDocument();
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

  test("cada tipo tem a sua cápsula, com o nome acessível, e leva ao detalhe", async () => {
    install(freeText());
    renderScreen();
    await screen.findByRole("heading", { level: 1, name: "Artefatos" });

    for (const [title, type, id] of [
      ["Notícias da manhã", "Notícias", "art-noticias"],
      ["Resumo da caixa de entrada", "Resumo de e-mail", "art-email"],
      ["Aula de jardinagem", "Transcrição", "art-video"],
    ] as const) {
      const link = within(list()).getByRole("link", { name: title });
      expect(within(link.closest("li") as HTMLElement).getByRole("img", { name: type })).toBeInTheDocument();
      expect(link).toHaveAttribute("href", `/user-1/notas/${id}`);
    }
  });
});
