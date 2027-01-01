import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { FAKE_PERSONAL_PROJECT, projectsArea } from "@/test/fake-api/projects";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { resetMarkCatalogStore, seedMarkCatalogStore } from "@/lib/projects/mark-catalog";
import { setReadOnly } from "@/lib/session/read-only-store";
import { MARK_CATALOG } from "@/test/mark-catalog-fixture";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/projetos/project-personal",
}));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ProjectDetailScreen } = await import("./ProjectDetailScreen");

let api: FakeApi;

/** `count` itens numerados; o de número maior é o mexido por último. */
const numbered = <T,>(count: number, make: (id: string, name: string, updatedAt: string) => T): T[] =>
  Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(2, "0");
    return make(`id-${n}`, n, `2026-09-10T10:${n}:00.000Z`);
  });

function install({ tasks = 0, artifacts = 0 } = {}) {
  api = createFakeApi({
    areas: [projectsArea, tasksArea, artifactsArea],
    seed: {
      tasks: numbered(tasks, (id, n, updatedAt) => taskFixture({ id: `task-${id}`, name: `Tarefa ${n}`, createdAt: "2026-09-01T12:00:00.000Z", updatedAt })),
      artifacts: numbered(artifacts, (id, n, updatedAt) => artifactFixture({ id: `art-${id}`, name: `Artefato ${n}`, updatedAt })),
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}

function renderProject(from?: string) {
  render(<ProjectDetailScreen userId="user-1" projectId={FAKE_PERSONAL_PROJECT.id} from={from} />);
}

const section = (name: string) => screen.getByRole("region", { name });
const rows = (name: string) => within(section(name)).queryAllByRole("link").map((link) => link.getAttribute("href"));

beforeEach(() => { net.authedFetch.mockReset(); });
afterEach(() => setReadOnly(false));

test("abre com 10 tarefas e 10 artefatos, os mexidos por último, e o total de cada lista", async () => {
  install({ tasks: 23, artifacts: 12 });
  renderProject();

  const heading = await screen.findByRole("heading", { level: 1, name: "diario" });
  expect(heading).toBeInTheDocument();
  expect(heading.parentElement?.querySelector("p")).toBeNull();
  const markButton = screen.getByRole("button", { name: "Editar aparência" });
  expect(markButton.nextElementSibling).toBe(heading.parentElement);
  expect(markButton.querySelector("[data-project-mark]")).not.toBeNull();
  expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Alterar" })).not.toBeInTheDocument();

  expect(rows("Tarefas")).toHaveLength(10);
  expect(rows("Tarefas")[0]).toBe("/user-1/tarefas/task-id-23");
  expect(within(section("Tarefas")).getByText("23")).toBeInTheDocument();
  expect(rows("Artefatos")).toHaveLength(10);
  expect(rows("Artefatos")[0]).toBe("/user-1/notas/art-id-12");
  expect(within(section("Artefatos")).getByText("12")).toBeInTheDocument();
});

test("cada lista cresce de 10 em 10, sozinha, e volta a 10", async () => {
  install({ tasks: 23, artifacts: 12 });
  renderProject();

  fireEvent.click(await screen.findByRole("button", { name: "Mostrar mais 10" }));
  await waitFor(() => expect(rows("Tarefas")).toHaveLength(20));
  expect(rows("Artefatos")).toHaveLength(10);

  fireEvent.click(within(section("Tarefas")).getByRole("button", { name: "Mostrar mais 3" }));
  await waitFor(() => expect(rows("Tarefas")).toHaveLength(23));
  expect(within(section("Tarefas")).queryByRole("button", { name: /Mostrar mais/ })).not.toBeInTheDocument();

  fireEvent.click(within(section("Artefatos")).getByRole("button", { name: "Mostrar mais 2" }));
  await waitFor(() => expect(rows("Artefatos")).toHaveLength(12));
  expect(rows("Tarefas")).toHaveLength(23);

  fireEvent.click(within(section("Tarefas")).getByRole("button", { name: "Mostrar menos" }));
  expect(rows("Tarefas")).toHaveLength(10);
  expect(rows("Artefatos")).toHaveLength(12);
});

test("o símbolo do tipo de tarefa de pessoa na lista do projeto leva o tipo para a cor", async () => {
  install({ tasks: 1 });
  renderProject();

  const link = await screen.findByRole("link", { name: /Tarefa 01/ });
  const mark = within(link).getByRole("img", { name: "Padrão" });
  expect(mark).toHaveAttribute("data-actor", "human");
  expect(mark).toHaveAttribute("data-kind", "common");
});

test("com até 10 não há botão de expandir, e a lista vazia diz que não há", async () => {
  install({ tasks: 10 });
  renderProject();

  await screen.findByRole("heading", { level: 1, name: "diario" });
  expect(screen.queryByRole("button", { name: /Mostrar/ })).not.toBeInTheDocument();
  expect(within(section("Artefatos")).getByText("Nenhum artefato neste projeto.")).toBeInTheDocument();
});

test("a falha ao pedir mais mantém a lista e avisa", async () => {
  install({ tasks: 12 });
  renderProject();
  const more = await screen.findByRole("button", { name: "Mostrar mais 2" });

  api.failNext("GET", `/api/projects/${FAKE_PERSONAL_PROJECT.id}`, 500);
  fireEvent.click(more);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível atualizar o projeto.");
  expect(rows("Tarefas")).toHaveLength(10);
});

test("a descrição é escrita na própria tela", async () => {
  install();
  renderProject();

  fireEvent.click(await screen.findByRole("button", { name: "Adicionar descrição" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Descrição do projeto" }), { target: { value: "A reforma da casa." } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
  expect(screen.getByText("A reforma da casa.")).toBeInTheDocument();
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { description: "A reforma da casa." } });

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Editar descrição" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.getByText("A reforma da casa.")).toBeInTheDocument();
});

test("o voltar leva ao detalhe de onde se veio", async () => {
  install();
  renderProject("/user-1/notas/art-1");

  expect(await screen.findByRole("link", { name: "Voltar para o artefato" })).toHaveAttribute("href", "/user-1/notas/art-1");
});

test("projeto que não existe, ou que não é do usuário, diz só que não há projeto", async () => {
  install();
  render(<ProjectDetailScreen userId="user-1" projectId="outro" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Projeto não encontrado.");
});

test("permite editar o glifo predefinido e a cor específica clicando no ícone ou pelo menu, e voltar ao automático", async () => {
  install();
  renderProject();

  await screen.findByRole("heading", { level: 1, name: "diario" });
  expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Alterar" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Editar aparência" }));
  expect(screen.getByRole("region", { name: "Aparência" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Nó / entrelaçado" }));
  fireEvent.click(screen.getByRole("button", { name: "Verde-água" }));
  expect(screen.getByText("Nó / entrelaçado · Verde-água")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument());
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { glyph: "knot", color: "teal" } });

  const headingMark = screen.getByRole("button", { name: "Editar aparência" }).querySelector("[data-project-mark]");
  expect(headingMark).toHaveAttribute("data-project-glyph", "knot");
  expect(headingMark).toHaveAttribute("data-neutral", "false");

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Editar aparência" }));
  fireEvent.click(screen.getByRole("button", { name: "Automático" }));
  fireEvent.click(screen.getByRole("button", { name: "Automática" }));
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument());
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { glyph: null, color: null } });
  const resetMark = screen.getByRole("button", { name: "Editar aparência" }).querySelector("[data-project-mark]");
  expect(resetMark).toHaveAttribute("data-project-glyph", "wave");
  expect(resetMark).toHaveAttribute("data-neutral", "true");

  // A cor de antes não pode voltar ao formulário, nem ao que se salva depois.
  fireEvent.click(screen.getByRole("button", { name: "Editar aparência" }));
  expect(screen.getByRole("button", { name: "Automática" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument());
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { glyph: null, color: null } });
});

test("falha ao salvar aparência avisa e cancelar descarta sem gravar", async () => {
  install();
  renderProject();

  await screen.findByRole("heading", { level: 1, name: "diario" });
  fireEvent.click(screen.getByRole("button", { name: "Editar aparência" }));
  fireEvent.click(screen.getByRole("button", { name: "Nó / entrelaçado" }));
  fireEvent.click(screen.getByRole("button", { name: "Âmbar" }));

  api.failNext("PATCH", `/api/projects/${FAKE_PERSONAL_PROJECT.id}`, 500);
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível salvar a aparência. Tente novamente.");
  expect(screen.getByRole("group", { name: "Escolher glifo do projeto" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument();
  const headingMark = screen.getByRole("button", { name: "Editar aparência" }).querySelector("[data-project-mark]");
  expect(headingMark).toHaveAttribute("data-project-glyph", "wave");
  expect(headingMark).toHaveAttribute("data-neutral", "true");
});

test("no modo somente leitura o ícone fica estático e não abre edição", async () => {
  setReadOnly(true);
  install();
  renderProject();

  const heading = await screen.findByRole("heading", { level: 1, name: "diario" });
  expect(screen.queryByRole("button", { name: "Editar aparência" })).not.toBeInTheDocument();
  const staticMark = heading.parentElement?.previousElementSibling?.querySelector("[data-project-mark]");
  expect(staticMark).not.toBeNull();
});

test("filtra glifos sem distinguir acentos, permite escolher novo glifo e avisa quando nada combina", async () => {
  install();
  renderProject();

  await screen.findByRole("heading", { level: 1, name: "diario" });
  fireEvent.click(screen.getByRole("button", { name: "Editar aparência" }));

  const search = screen.getByRole("searchbox", { name: "Buscar glifo" });
  fireEvent.change(search, { target: { value: "cafe" } });

  const coffeeButton = screen.getByRole("button", { name: "Café" });
  expect(coffeeButton).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Nó / entrelaçado" })).not.toBeInTheDocument();

  fireEvent.change(search, { target: { value: "triangulo" } });
  expect(screen.getByRole("button", { name: "Triângulo" })).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "hexagono" } });
  expect(screen.getByRole("button", { name: "Hexágono" })).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "inexistente-xyz" } });
  expect(screen.getByText("Nenhum glifo encontrado.")).toBeInTheDocument();

  fireEvent.change(search, { target: { value: "foguete" } });
  fireEvent.click(screen.getByRole("button", { name: "Foguete / lançamento" }));
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument());
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { glyph: "rocket", color: null } });
  const headingMark = screen.getByRole("button", { name: "Editar aparência" }).querySelector("[data-project-mark]");
  expect(headingMark).toHaveAttribute("data-project-glyph", "rocket");
});

const preview = () => document.querySelector("[data-appearance-preview]") as HTMLElement;
const previewDrawing = () => [...preview().querySelectorAll("svg path")].map((path) => path.getAttribute("d"));

async function openAppearance() {
  await screen.findByRole("heading", { level: 1, name: "diario" });
  fireEvent.click(screen.getByRole("button", { name: "Editar aparência" }));
}

test("o seletor mostra as categorias, os glifos e as cores na ordem do catálogo", async () => {
  seedMarkCatalogStore({
    ...MARK_CATALOG,
    categories: [{ id: "b", label: "Segunda letra" }, { id: "a", label: "Primeira letra" }],
    glyphs: [
      { id: "wave", label: "Zebra", category: "b", paths: ["M1 1h1"] },
      { id: "kite", label: "Pipa", category: "a", paths: ["M2 2h2"] },
      { id: "sun", label: "Abelha", category: "b", paths: ["M3 3h3"] },
    ],
    colors: [{ id: "rose", label: "Rosa", hue: 345 }, { id: "teal", label: "Verde-água", hue: 185 }],
  });
  install();
  renderProject();
  await openAppearance();

  const glyphs = screen.getByRole("group", { name: "Escolher glifo do projeto" });
  expect([...glyphs.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Zebra", "Abelha", "Pipa"]);
  expect(glyphs.textContent).toBe("Segunda letraPrimeira letra");
  expect([...within(glyphs).getByRole("button", { name: "Pipa" }).querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(["M2 2h2"]);
  const colors = screen.getByRole("group", { name: "Escolher cor do projeto" });
  expect([...colors.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual(["Rosa", "Verde-água"]);
});

test("o automático mostra a marca automática dos detalhes, e a escolha mostra a do catálogo", async () => {
  install();
  api.store.table("project-descriptions").set(FAKE_PERSONAL_PROJECT.id, { id: FAKE_PERSONAL_PROJECT.id, glyph: "knot", color: "rose" });
  renderProject();
  await openAppearance();

  expect(preview()).toHaveTextContent("Nó / entrelaçado · Rosa");
  expect(previewDrawing()).toEqual(["M1 1h1", "M1 2h1"]);

  fireEvent.click(screen.getByRole("button", { name: "Automático" }));
  fireEvent.click(screen.getByRole("button", { name: "Automática" }));

  expect(preview()).toHaveTextContent("Pulso / movimento (automático) · Automática");
  expect(previewDrawing()).toEqual(["M2 1h1"]);
  expect(preview().querySelector("[data-project-mark]")).toHaveAttribute("data-neutral", "true");

  fireEvent.click(screen.getByRole("button", { name: "Âmbar" }));
  expect(preview().querySelector<HTMLElement>("[data-project-mark]")?.style.getPropertyValue("--project-hue")).toBe("77");
});

test("sem catálogo o seletor avisa, e salvar mantém a escolha que o projeto já tem", async () => {
  resetMarkCatalogStore();
  window.localStorage.clear();
  install();
  api.store.table("project-descriptions").set(FAKE_PERSONAL_PROJECT.id, { id: FAKE_PERSONAL_PROJECT.id, glyph: "knot", color: "rose" });
  api.failNext("GET", "/api/projects/mark-catalog", 503);
  renderProject();
  await openAppearance();

  expect(screen.getByText("Os glifos ainda não carregaram.")).toBeInTheDocument();
  expect(screen.queryByText("Nenhum glifo encontrado.")).not.toBeInTheDocument();
  expect(preview().querySelector<HTMLElement>("[data-project-mark]")?.style.getPropertyValue("--project-hue")).toBe("345");

  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Aparência" })).not.toBeInTheDocument());
  expect(api.calls.at(-1)).toMatchObject({ method: "PATCH", body: { glyph: "knot", color: "rose" } });
});
