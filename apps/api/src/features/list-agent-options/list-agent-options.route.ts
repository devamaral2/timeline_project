import type { AgentOptionsDto, AgentProfileName } from "@repo/contracts";
import { type AgentProfile, profileAllows } from "../../api-core/agents/agent-profile";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const listAgentOptionsOperation = {
  method: "GET",
  path: "/api/requests/agents",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

interface AgentOptionsSource {
  /** Os perfis que rodam neste ambiente (os mesmos que a tarefa agendada aceita); vazio sem os agentes pi. */
  available: readonly AgentProfileName[];
  profile: (name: AgentProfileName) => Pick<AgentProfile, "label" | "users">;
  /** O dono das integracoes (`AGENT_OWNER_USER_ID`): so ele recebe os perfis `users: owner`. */
  ownerUserId: string | undefined;
}

/**
 * `GET /api/requests/agents`: os perfis de agente que a pessoa pode escolher (a tarefa agendada, ADR 0038), com o
 * rotulo de cada um. Os perfis so do dono nao vem para as outras contas, e a lista segue a ordem de `available`.
 */
export function listAgentOptionsRoute({ available, profile, ownerUserId }: AgentOptionsSource): ApiRoute {
  return {
    ...listAgentOptionsOperation,
    handler: ({ actor }): AgentOptionsDto => ({
      agents: available.flatMap((name) => {
        const found = profile(name);
        return profileAllows(found, actor.userId, ownerUserId) ? [{ name, label: found.label }] : [];
      }),
    }),
  };
}
