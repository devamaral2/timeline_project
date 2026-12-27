import type { AvailableSkillsDto, SkillInstallationDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { PersonSkillsUseCase } from "./person-skills.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listAvailableSkillsOperation = { method: "GET", path: "/api/ai/skills/available", status: 200, ...session } as const satisfies ApiRouteOperation;
export const installSkillOperation = { method: "POST", path: "/api/ai/skills", status: 201, ...session } as const satisfies ApiRouteOperation;
export const removeSkillOperation = { method: "DELETE", path: "/api/ai/skills/:skillId", status: 204, ...session } as const satisfies ApiRouteOperation;

export function listAvailableSkillsRoute(skills: PersonSkillsUseCase): ApiRoute<AvailableSkillsDto> {
  return { ...listAvailableSkillsOperation, handler: ({ actor, query }) => skills.available(actor.userId, query.source) };
}

export function installSkillRoute(skills: PersonSkillsUseCase): ApiRoute<SkillInstallationDto> {
  return { ...installSkillOperation, handler: ({ actor, body }) => skills.install(actor.userId, body) };
}

export function removeSkillRoute(skills: PersonSkillsUseCase): ApiRoute<void> {
  return { ...removeSkillOperation, handler: ({ actor, params }) => skills.remove(actor.userId, params.skillId ?? "") };
}
