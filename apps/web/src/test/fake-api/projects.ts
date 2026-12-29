import type { CreateProjectInput, ProjectComputerDto, ProjectDto, UpdateProjectInput } from "@repo/contracts";
import { createProjectInputSchema, projectDetailSchema, projectInfoSchema, projectMarkCatalogSchema, projectSchema, projectSummarySchema, updateProjectInputSchema } from "@repo/contracts/schemas";
import { githubRepositoryFrom } from "@repo/contracts/external-writes";
import { z } from "zod";
import { MARK_CATALOG } from "../mark-catalog-fixture";
import { projectFixture } from "../project-fixture";
import type { FakeArea, FakeStore } from ".";
import { artifactsOfProject } from "./artifacts";
import { taskCardsOfProject } from "./tasks";

/**
 * Área de projetos: a lista do usuário e a criação. Enquanto nada escolhe o projeto, toda tarefa e todo pedido da API
 * falsa ficam no `diario`, como na API real. O nome vale como a API o guarda: sem os espaços das pontas, de 1 a 60
 * caracteres, e único sem distinguir maiúsculas (o `diario` já ocupa o dele).
 */

/** O projeto padrão de todo dado criado na API falsa. */
export const FAKE_PERSONAL_PROJECT: ProjectDto = projectFixture("project-personal", "diario", true);

const PROJECTS = "projects";
const MAX_NAME_LENGTH = 60;
const PROJECT_META = "project-descriptions";
const EPOCH = "2026-09-01T12:00:00.000Z";

interface StoredProjectMeta {
  id: string;
  description?: string;
  glyph?: string | null;
  color?: string | null;
  repository?: string | null;
  computers?: ProjectComputerDto[];
}

/** A marca que o projeto teria sem escolha. */
function automaticMarkOf(project: ProjectDto) {
  const { glyph, hue } = projectFixture(project.id, project.name, project.personal);
  return { glyph, hue };
}

/** O projeto com a marca em uso: a escolha guardada (`null` volta ao automático) ou a automática, como a API resolve. */
function withMeta(store: FakeStore, project: ProjectDto): ProjectDto {
  const stored = store.table<StoredProjectMeta>(PROJECT_META).get(project.id);
  const glyph = stored?.glyph === undefined ? (project.glyphChosen ? project.glyph : null) : stored.glyph;
  const color = stored?.color === null ? undefined : (stored?.color ?? project.color);
  const automatic = automaticMarkOf(project);
  return {
    id: project.id,
    name: project.name,
    personal: project.personal,
    glyph: glyph ?? automatic.glyph,
    glyphChosen: glyph !== null,
    hue: color ? (MARK_CATALOG.colors.find((item) => item.id === color)?.hue ?? null) : automatic.hue,
    ...(color ? { color } : {}),
  };
}

/** O que se guarda além da marca: para o seed (`{ "project-descriptions": [{ id, description, repository, computers }] }`). */
function infoOf(store: FakeStore, project: ProjectDto) {
  const stored = store.table<StoredProjectMeta>(PROJECT_META).get(project.id);
  return {
    ...withMeta(store, project),
    description: stored?.description ?? "",
    repository: stored?.repository ?? null,
    automatic: automaticMarkOf(project),
    createdAt: EPOCH,
    updatedAt: EPOCH,
  };
}

const computersOf = (store: FakeStore, project: ProjectDto) => store.table<StoredProjectMeta>(PROJECT_META).get(project.id)?.computers ?? [];

function summaryOf(store: FakeStore, project: ProjectDto) {
  const { description, repository } = infoOf(store, project);
  return { ...withMeta(store, project), description, repository, computers: computersOf(store, project) };
}

function others(store: FakeStore): ProjectDto[] {
  return [...store.table<ProjectDto>(PROJECTS).values()]
    .filter((project) => !project.personal)
    .map((project) => withMeta(store, project));
}

/** O projeto pelo id: o `diario` ou um criado (ou semeado) na API falsa. `undefined` quando não existe. */
export function fakeProjectById(store: FakeStore, id: string): ProjectDto | undefined {
  const found = id === FAKE_PERSONAL_PROJECT.id ? FAKE_PERSONAL_PROJECT : store.table<ProjectDto>(PROJECTS).get(id);
  return found ? withMeta(store, found) : undefined;
}

export const projectsArea: FakeArea = {
  name: "projects",
  routes: [
    // Antes de `:projectId`, que também casaria com este caminho.
    {
      method: "GET",
      path: "/api/projects/mark-catalog",
      output: projectMarkCatalogSchema,
      handle: () => ({ status: 200, body: MARK_CATALOG }),
    },
    {
      method: "GET",
      path: "/api/projects/:projectId",
      output: projectDetailSchema,
      handle: (request, store) => {
        const project = fakeProjectById(store, request.params.projectId);
        if (!project) return { status: 404 };
        const tasks = taskCardsOfProject(store, project.id);
        const artifacts = artifactsOfProject(store, project.id);
        return {
          status: 200,
          body: {
            ...infoOf(store, project),
            computers: computersOf(store, project),
            tasks: { items: tasks.slice(0, Number(request.query.get("taskLimit") ?? 10)), total: tasks.length },
            artifacts: { items: artifacts.slice(0, Number(request.query.get("artifactLimit") ?? 10)), total: artifacts.length },
          },
        };
      },
    },
    {
      method: "PATCH",
      path: "/api/projects/:projectId",
      input: updateProjectInputSchema,
      output: projectInfoSchema,
      handle: (request, store) => {
        const project = fakeProjectById(store, request.params.projectId);
        if (!project) return { status: 404 };
        const body = request.body as UpdateProjectInput;
        // Como a API: o contrato aceita qualquer id, e quem recusa o que está fora do catálogo é o servidor.
        if (body.glyph && !MARK_CATALOG.glyphs.some((item) => item.id === body.glyph)) return { status: 400 };
        if (body.color && !MARK_CATALOG.colors.some((item) => item.id === body.color)) return { status: 400 };
        const repository = body.repository ? githubRepositoryFrom(body.repository) : null;
        if (body.repository && !repository) return { status: 400 };
        const table = store.table<StoredProjectMeta>(PROJECT_META);
        const prev = table.get(project.id) ?? { id: project.id };
        const next: StoredProjectMeta = {
          ...prev,
          ...(body.description !== undefined ? { description: body.description.trim() } : {}),
          ...(body.glyph !== undefined ? { glyph: body.glyph } : {}),
          ...(body.color !== undefined ? { color: body.color } : {}),
          ...(body.repository !== undefined ? { repository } : {}),
        };
        table.set(project.id, next);
        return { status: 200, body: infoOf(store, project) };
      },
    },
    {
      method: "GET",
      path: "/api/projects",
      output: z.array(projectSummarySchema),
      handle: (_request, store) => {
        const rest = others(store).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
        return { status: 200, body: [FAKE_PERSONAL_PROJECT, ...rest].map((project) => summaryOf(store, project)) };
      },
    },
    {
      method: "POST",
      path: "/api/projects",
      input: createProjectInputSchema,
      output: projectSchema,
      handle: (request, store) => {
        const body = request.body as CreateProjectInput;
        const name = body.name.trim();
        const length = [...name].length;
        if (length === 0 || length > MAX_NAME_LENGTH) return { status: 400 };
        const taken = [FAKE_PERSONAL_PROJECT, ...others(store)].some((project) => project.name.toLowerCase() === name.toLowerCase());
        if (taken) return { status: 409 };
        const project = projectFixture(store.nextId("project"), name);
        store.table<ProjectDto>(PROJECTS).set(project.id, project);
        const repository = body.repository ? githubRepositoryFrom(body.repository) : null;
        if (body.repository && !repository) return { status: 400 };
        store.table<StoredProjectMeta>(PROJECT_META).set(project.id, { id: project.id, description: body.description?.trim() ?? "", repository });
        return { status: 201, body: project };
      },
    },
  ],
};
