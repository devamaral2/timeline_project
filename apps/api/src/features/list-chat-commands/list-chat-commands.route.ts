import { personChatCommands, type PersonChatCommandsDto } from "@repo/contracts";
import { type PersonAgentStore, type PersonSkillStore, readPersonAgents, usableKeyNames, type VaultKeyStore } from "@repo/domain";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const listChatCommandsOperation = {
  method: "GET",
  path: "/api/requests/commands",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/commands`: os comandos `/` que esta pessoa pode mandar como mensagem (ADR 0106), com os agentes dela que
 * atendem cada um. As regras sao do contrato, as mesmas que o worker aplica ao receber a mensagem.
 */
export function listChatCommandsRoute(agents: PersonAgentStore, skills: Pick<PersonSkillStore, "list">, vaultKeys: Pick<VaultKeyStore, "list">): ApiRoute {
  return {
    ...listChatCommandsOperation,
    handler: async ({ actor: { userId } }): Promise<PersonChatCommandsDto> => {
      const [person, installed, keys] = await Promise.all([readPersonAgents(agents, userId), skills.list(userId), vaultKeys.list(userId)]);
      return { commands: personChatCommands(person.agents, installed, usableKeyNames(keys)) };
    },
  };
}
