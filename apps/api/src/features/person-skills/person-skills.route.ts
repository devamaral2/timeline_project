import type { AvailableSkillsDto, InstalledSkillDto, ReadableFilesDto, SkillInstallationDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { PersonSkillsUseCase } from "./person-skills.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listAvailableSkillsOperation = { method: "GET", path: "/api/ai/skills/available", status: 200, ...session } as const satisfies ApiRouteOperation;
export const installSkillOperation = { method: "POST", path: "/api/ai/skills", status: 201, ...session } as const satisfies ApiRouteOperation;
export const createSkillOperation = { method: "POST", path: "/api/ai/skills/created", status: 201, ...session } as const satisfies ApiRouteOperation;
export const updateSkillOperation = { method: "PUT", path: "/api/ai/skills/:skillId", status: 200, ...session } as const satisfies ApiRouteOperation;
export const removeSkillOperation = { method: "DELETE", path: "/api/ai/skills/:skillId", status: 204, ...session } as const satisfies ApiRouteOperation;
export const readSkillFilesOperation = { method: "GET", path: "/api/ai/skills/:skillId/files", status: 200, ...session } as const satisfies ApiRouteOperation;
export const readRoleFilesOperation = { method: "GET", path: "/api/ai/roles/:role/files", status: 200, ...session } as const satisfies ApiRouteOperation;

export function listAvailableSkillsRoute(skills: PersonSkillsUseCase): ApiRoute<AvailableSkillsDto> {
  return { ...listAvailableSkillsOperation, handler: ({ actor, query }) => skills.available(actor.userId, query.source) };
}

export function installSkillRoute(skills: PersonSkillsUseCase): ApiRoute<SkillInstallationDto> {
  return { ...installSkillOperation, handler: ({ actor, body }) => skills.install(actor.userId, body) };
}

export function createSkillRoute(skills: PersonSkillsUseCase): ApiRoute<InstalledSkillDto> {
  return { ...createSkillOperation, handler: ({ actor, body }) => skills.create(actor.userId, body) };
}

export function updateSkillRoute(skills: PersonSkillsUseCase): ApiRoute<InstalledSkillDto> {
  return { ...updateSkillOperation, handler: ({ actor, params, body }) => skills.update(actor.userId, params.skillId ?? "", body) };
}

export function removeSkillRoute(skills: PersonSkillsUseCase): ApiRoute<void> {
  return { ...removeSkillOperation, handler: ({ actor, params }) => skills.remove(actor.userId, params.skillId ?? "") };
}

export function readSkillFilesRoute(skills: PersonSkillsUseCase): ApiRoute<ReadableFilesDto> {
  return { ...readSkillFilesOperation, handler: ({ actor, params }) => skills.files(actor.userId, params.skillId ?? "") };
}

export function readRoleFilesRoute(skills: PersonSkillsUseCase): ApiRoute<ReadableFilesDto> {
  return { ...readRoleFilesOperation, handler: ({ params }) => skills.roleFiles(params.role ?? "") };
}
