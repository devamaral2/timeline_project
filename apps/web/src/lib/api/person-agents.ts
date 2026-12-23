import type {
  CreatePersonAgentInput, PersonAgentDto, PersonAgentsDto, UpdatePersonAgentInput,
} from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const personAgentsRoutes = {
  listPersonAgents: "GET /api/ai/agents",
  createPersonAgent: "POST /api/ai/agents",
  updatePersonAgent: "PATCH /api/ai/agents/{agentId}",
  removePersonAgent: "DELETE /api/ai/agents/{agentId}",
} as const;

const agentPath = (id: string) => `/api/ai/agents/${encodeURIComponent(id)}`;

/** Os agentes da pessoa, o modelo do Roteador, os prontos removidos e os exemplos (spec #509). */
export function listPersonAgents(): Promise<PersonAgentsDto> {
  return apiRequest<PersonAgentsDto>("GET", "/api/ai/agents");
}

export function createPersonAgent(input: CreatePersonAgentInput): Promise<PersonAgentDto> {
  return apiRequest<PersonAgentDto>("POST", "/api/ai/agents", { body: input });
}

/** So o que muda; `model: null` volta a seguir a conversa. */
export function updatePersonAgent(id: string, input: UpdatePersonAgentInput): Promise<PersonAgentDto> {
  return apiRequest<PersonAgentDto>("PATCH", agentPath(id), { body: input });
}

export function removePersonAgent(id: string): Promise<void> {
  return apiRequest<void>("DELETE", agentPath(id));
}
