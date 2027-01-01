import type { CreateProjectInput, ProjectDetailDto, ProjectDto, ProjectInfoDto, ProjectMarkCatalogDto, ProjectSummaryDto, UpdateProjectInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const projectsRoutes = {
  listProjects: "GET /api/projects",
  createProject: "POST /api/projects",
  getProject: "GET /api/projects/{projectId}",
  updateProjectDescription: "PATCH /api/projects/{projectId}",
  getProjectMarkCatalog: "GET /api/projects/mark-catalog",
} as const;

/** O catalogo da marca do projeto; `undefined` quando `knownVersion` ainda e a atual. */
export function getProjectMarkCatalog(knownVersion?: string): Promise<ProjectMarkCatalogDto | undefined> {
  return apiRequest<ProjectMarkCatalogDto | undefined>("GET", "/api/projects/mark-catalog", { ifNoneMatch: knownVersion });
}

/** Os projetos do usuario: `diario` primeiro e os outros por nome. */
export function listProjects(): Promise<ProjectSummaryDto[]> {
  return apiRequest<ProjectSummaryDto[]>("GET", "/api/projects");
}

/**
 * Cria um projeto; só o nome é obrigatório. Nome repetido (sem distinguir maiusculas) volta como `ApiRequestError` de tipo
 * `conflict`; nome vazio ou longo demais, ou repositório que não é do GitHub, `invalid_input`.
 */
export function createProject(input: CreateProjectInput): Promise<ProjectDto> {
  return apiRequest<ProjectDto>("POST", "/api/projects", { body: input });
}

/** Os detalhes do projeto, com as `taskLimit` primeiras tarefas e os `artifactLimit` primeiros artefatos. */
export function getProject(id: string, limits: { taskLimit: number; artifactLimit: number }): Promise<ProjectDetailDto> {
  return apiRequest<ProjectDetailDto>("GET", `/api/projects/${encodeURIComponent(id)}`, { query: limits });
}

/** Atualiza descrição, glifo, cor e/ou repositório do projeto; `null` em `glyph`/`color` volta ao automático, e em `repository` o tira. */
export function updateProject(id: string, patch: UpdateProjectInput): Promise<ProjectInfoDto> {
  return apiRequest<ProjectInfoDto>("PATCH", `/api/projects/${encodeURIComponent(id)}`, { body: patch });
}

/** Troca a descrição do projeto; vazia apaga a que havia. */
export function updateProjectDescription(id: string, description: string): Promise<ProjectInfoDto> {
  return updateProject(id, { description });
}
