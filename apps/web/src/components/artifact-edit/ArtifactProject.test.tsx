import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { ProjectDto } from "@repo/contracts";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { artifactFixture, artifactsArea } from "@/test/fake-api/artifacts";
import { FAKE_PERSONAL_PROJECT, projectsArea } from "@/test/fake-api/projects";
import { taskFixture, tasksArea } from "@/test/fake-api/tasks";
import { projectFixture } from "@/test/project-fixture";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { EditNoteRoute, NewNoteRoute } = await import("@/components/new-item/NewItemRoutes");

const CASA: ProjectDto = projectFixture("project-casa", "Casa");

let api: FakeApi;

function install(seed: Parameters<typeof createFakeApi>[0]["seed"] = {}) {
  api = createFakeApi({ areas: [artifactsArea, tasksArea, projectsArea], seed: { projects: [CASA], ...seed } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

const stored = (project: ProjectDto) =>
  artifactFixture({ id: "art-1", name: "Tintas", data: { body: "Branco" }, revision: 2, project });

async function choose(current: string, name: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Projeto: ${current}. Trocar` }));
  const dialog = screen.getByRole("dialog", { name: "Projeto" });
  fireEvent.click(await within(dialog).findByRole("button", { name: `Escolher “${name}”` }));
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
}

const writes = () => api.calls.filter((call) => call.method !== "GET");

async function writtenBody(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(replace).toHaveBeenCalled());
  return writes().at(-1)?.body as Record<string, unknown>;
}

beforeEach(() => {
  net.authedFetch.mockReset();
  replace.mockReset();
});

test("sem escolher, a criação não manda projeto e o campo mostra diario", async () => {
  install();
  render(<NewNoteRoute userId="user-1" />);
  expect(screen.getByRole("button", { name: "Projeto: diario. Trocar" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Branco" } });
  save();
  expect(await writtenBody()).not.toHaveProperty("projectId");
});

test("criar a nota num projeto existente manda o projectId", async () => {
  install();
  render(<NewNoteRoute userId="user-1" />);
  await choose("diario", "Casa");
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Branco" } });
  save();
  expect(await writtenBody()).toMatchObject({ type: "text", projectId: CASA.id });
});

/** Liga uma tarefa pelo "+" do formulário. */
async function linkTask(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "Adicionar tarefa" }));
  fireEvent.click(await screen.findByRole("button", { name: `Escolher “${name}”` }));
}

const taskInCasa = () => taskFixture({ id: "ev-1", name: "Pintar a sala", status: "todo", project: CASA });

test("com uma tarefa ligada e sem escolha, o campo mostra o projeto dela e o corpo não manda projeto", async () => {
  install({ tasks: [taskInCasa()] });
  render(<NewNoteRoute userId="user-1" />);
  await linkTask("Pintar a sala");
  expect(screen.getByRole("button", { name: "Projeto: Casa. Trocar" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Branco" } });
  save();
  expect(await writtenBody()).not.toHaveProperty("projectId");
});

test("escolher diario de propósito vale mais que o projeto da tarefa ligada", async () => {
  install({ tasks: [taskInCasa()] });
  render(<NewNoteRoute userId="user-1" />);
  await linkTask("Pintar a sala");
  await choose("Casa", FAKE_PERSONAL_PROJECT.name);
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Branco" } });
  save();
  expect(await writtenBody()).toMatchObject({ projectId: FAKE_PERSONAL_PROJECT.id, taskIds: ["ev-1"] });
});

test("um projeto novo pode ser criado no próprio formulário e já fica escolhido", async () => {
  install();
  render(<NewNoteRoute userId="user-1" />);
  fireEvent.click(screen.getByRole("button", { name: "Projeto: diario. Trocar" }));
  const dialog = screen.getByRole("dialog", { name: "Projeto" });
  fireEvent.change(within(dialog).getByRole("searchbox", { name: "Buscar projeto" }), { target: { value: "Reforma" } });
  fireEvent.click(await within(dialog).findByRole("button", { name: "Criar “Reforma”" }));
  await screen.findByRole("button", { name: "Projeto: Reforma. Trocar" });
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Branco" } });
  save();
  const body = await writtenBody();
  expect(writes()[0]).toMatchObject({ method: "POST", pathname: "/api/projects", body: { name: "Reforma" } });
  expect(body.projectId).toEqual(expect.any(String));
});

test("na edição, voltar para diario manda null", async () => {
  install({ artifacts: [stored(CASA)], projects: [CASA] });
  render(<EditNoteRoute userId="user-1" noteId="art-1" />);
  await choose("Casa", FAKE_PERSONAL_PROJECT.name);
  save();
  expect(await writtenBody()).toMatchObject({ projectId: null });
});

test("na edição sem trocar o projeto, o projectId não vai", async () => {
  install({ artifacts: [stored(CASA)] });
  render(<EditNoteRoute userId="user-1" noteId="art-1" />);
  await screen.findByRole("button", { name: "Projeto: Casa. Trocar" });
  fireEvent.change(screen.getByLabelText("Conteúdo da nota"), { target: { value: "Azul" } });
  save();
  expect(await writtenBody()).not.toHaveProperty("projectId");
});
