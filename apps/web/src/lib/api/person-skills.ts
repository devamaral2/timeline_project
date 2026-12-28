import type { AgentRole, AvailableSkillsDto, InstallSkillInput, ReadableFilesDto, SkillInstallationDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const personSkillsRoutes = {
  listAvailableSkills: "GET /api/ai/skills/available",
  installPersonSkill: "POST /api/ai/skills",
  removePersonSkill: "DELETE /api/ai/skills/{skillId}",
  readSkillFiles: "GET /api/ai/skills/{skillId}/files",
  readRoleFiles: "GET /api/ai/roles/{role}/files",
} as const;

/** As skills de um repositorio do GitHub (ADR 0097), sem instalar nada. */
export function listAvailableSkills(source: string): Promise<AvailableSkillsDto> {
  return apiRequest<AvailableSkillsDto>("GET", "/api/ai/skills/available", { query: { source } });
}

export function installPersonSkill(input: InstallSkillInput): Promise<SkillInstallationDto> {
  return apiRequest<SkillInstallationDto>("POST", "/api/ai/skills", { body: input });
}

export function removePersonSkill(id: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/skills/${encodeURIComponent(id)}`);
}

/** Os arquivos de uma skill (ADR 0098): o id é o do recurso, na que vem com o app, ou o da instalada. */
export function readSkillFiles(id: string): Promise<ReadableFilesDto> {
  return apiRequest<ReadableFilesDto>("GET", `/api/ai/skills/${encodeURIComponent(id)}/files`);
}

/** As instruções que o app dá a todo agente com este acesso. */
export function readRoleFiles(role: AgentRole): Promise<ReadableFilesDto> {
  return apiRequest<ReadableFilesDto>("GET", `/api/ai/roles/${encodeURIComponent(role)}/files`);
}
