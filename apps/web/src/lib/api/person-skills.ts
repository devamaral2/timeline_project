import type { AgentRole, AvailableSkillsDto, InstalledSkillDto, InstallSkillInput, ReadableFilesDto, SkillInstallationDto, SkillTextInput } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const personSkillsRoutes = {
  listAvailableSkills: "GET /api/ai/skills/available",
  installPersonSkill: "POST /api/ai/skills",
  createPersonSkill: "POST /api/ai/skills/created",
  updatePersonSkill: "PUT /api/ai/skills/{skillId}",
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

/** Guarda uma skill que a pessoa escreveu (ADR 0110). */
export function createPersonSkill(input: SkillTextInput): Promise<InstalledSkillDto> {
  return apiRequest<InstalledSkillDto>("POST", "/api/ai/skills/created", { body: input });
}

/** Troca o texto de uma skill que a pessoa escreveu; o id é o mesmo. */
export function updatePersonSkill(id: string, input: SkillTextInput): Promise<InstalledSkillDto> {
  return apiRequest<InstalledSkillDto>("PUT", `/api/ai/skills/${encodeURIComponent(id)}`, { body: input });
}

export function removePersonSkill(id: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/skills/${encodeURIComponent(id)}`);
}

/** Os arquivos de uma skill (ADR 0108): o id é o do recurso, na que vem com o app, ou o da instalada. */
export function readSkillFiles(id: string): Promise<ReadableFilesDto> {
  return apiRequest<ReadableFilesDto>("GET", `/api/ai/skills/${encodeURIComponent(id)}/files`);
}

/** As instruções que o app dá a todo agente com este acesso. */
export function readRoleFiles(role: AgentRole): Promise<ReadableFilesDto> {
  return apiRequest<ReadableFilesDto>("GET", `/api/ai/roles/${encodeURIComponent(role)}/files`);
}
