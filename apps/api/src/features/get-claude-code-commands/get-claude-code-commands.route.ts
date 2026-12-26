import type { ClaudeCommandsDto } from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { claudeCodeOwner, claudeCodeProbe, type ClaudeCodeStatusSource } from "@repo/claude-code";

export const getClaudeCodeCommandsOperation = {
  method: "GET",
  path: "/api/requests/model/claude-code/commands",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/model/claude-code/commands`: os comandos `/` que o Claude Code da assinatura anuncia (ADR 0037),
 * sem os que so funcionam no terminal dele. 404 quando ele nao esta ligado aqui, o `claude` nao tem login ou quem pede
 * nao e o dono desta maquina (so ele usa o provedor).
 */
export function getClaudeCodeCommandsRoute(
  source: ClaudeCodeStatusSource = claudeCodeProbe,
  owner: () => Promise<string | undefined> = () => claudeCodeOwner(),
): ApiRoute {
  return {
    ...getClaudeCodeCommandsOperation,
    handler: async ({ actor }): Promise<ClaudeCommandsDto> => {
      if (actor.userId !== (await owner())) throw new NotFoundError();
      const status = await source.status();
      if (!status.available) throw new NotFoundError();
      return { commands: status.commands };
    },
  };
}
