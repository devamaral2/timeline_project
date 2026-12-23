import type { PersonAgentDto, PersonAgentsDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { PersonAgentsUseCase } from "./person-agents.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listPersonAgentsOperation = { method: "GET", path: "/api/ai/agents", status: 200, ...session } as const satisfies ApiRouteOperation;
export const createPersonAgentOperation = { method: "POST", path: "/api/ai/agents", status: 201, ...session } as const satisfies ApiRouteOperation;
export const updatePersonAgentOperation = { method: "PATCH", path: "/api/ai/agents/:agentId", status: 200, ...session } as const satisfies ApiRouteOperation;
export const removePersonAgentOperation = { method: "DELETE", path: "/api/ai/agents/:agentId", status: 204, ...session } as const satisfies ApiRouteOperation;

export function listPersonAgentsRoute(personAgents: PersonAgentsUseCase): ApiRoute<PersonAgentsDto> {
  return { ...listPersonAgentsOperation, handler: ({ actor }) => personAgents.list(actor.userId) };
}

export function createPersonAgentRoute(personAgents: PersonAgentsUseCase): ApiRoute<PersonAgentDto> {
  return { ...createPersonAgentOperation, handler: ({ actor, body }) => personAgents.create(actor.userId, body) };
}

export function updatePersonAgentRoute(personAgents: PersonAgentsUseCase): ApiRoute<PersonAgentDto> {
  return { ...updatePersonAgentOperation, handler: ({ actor, params, body }) => personAgents.update(actor.userId, params.agentId ?? "", body) };
}

export function removePersonAgentRoute(personAgents: PersonAgentsUseCase): ApiRoute<void> {
  return { ...removePersonAgentOperation, handler: ({ actor, params }) => personAgents.remove(actor.userId, params.agentId ?? "") };
}
