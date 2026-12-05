import type { ProjectDetailDto, ProjectDto, ProjectInfoDto, UpdateProjectInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const projectsRoutes = {
  listProjects: "GET /api/projects",
  createProject: "POST /api/projects",
  getProject: "GET /api/projects/{projectId}",
  updateProjectDescription: "PATCH /api/projects/{projectId}",
} as const;

/** Os projetos do usuario: `diario` primeiro e os outros por nome. */
export function listProjects(): Promise<ProjectDto[]> {
  return apiRequest<ProjectDto[]>("GET", "/api/projects");
}

/**
 * Cria um projeto pelo nome. Nome repetido (sem distinguir maiusculas) volta como `ApiRequestError` de tipo
 * `conflict`; nome vazio ou longo demais, `invalid_input`.
 */
export function createProject(name: string): Promise<ProjectDto> {
  return apiRequest<ProjectDto>("POST", "/api/projects", { body: { name } });
}

/** Os detalhes do projeto, com as `taskLimit` primeiras tarefas e os `artifactLimit` primeiros artefatos. */
export function getProject(id: string, limits: { taskLimit: number; artifactLimit: number }): Promise<ProjectDetailDto> {
  return apiRequest<ProjectDetailDto>("GET", `/api/projects/${encodeURIComponent(id)}`, { query: limits });
}

/** Atualiza descrição, glifo e/ou cor do projeto; `null` em `glyph`/`color` volta ao automático. */
export function updateProject(id: string, patch: UpdateProjectInput): Promise<ProjectInfoDto> {
  return apiRequest<ProjectInfoDto>("PATCH", `/api/projects/${encodeURIComponent(id)}`, { body: patch });
}

/** Troca a descrição do projeto; vazia apaga a que havia. */
export function updateProjectDescription(id: string, description: string): Promise<ProjectInfoDto> {
  return updateProject(id, { description });
}
