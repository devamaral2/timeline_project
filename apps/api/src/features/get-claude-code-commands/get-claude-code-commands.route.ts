import type { ClaudeCommandsDto } from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import { claudeCodeProbe, type ClaudeCodeStatusSource } from "../../infrastructure/claude-code/claude-code-probe";

export const getClaudeCodeCommandsOperation = {
  method: "GET",
  path: "/api/requests/model/claude-code/commands",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/requests/model/claude-code/commands`: os comandos `/` que o Claude Code da assinatura anuncia (ADR 0037),
 * sem os que so funcionam no terminal dele. 404 quando ele nao esta ligado aqui, ou o `claude` nao tem login.
 */
export function getClaudeCodeCommandsRoute(source: ClaudeCodeStatusSource = claudeCodeProbe): ApiRoute {
  return {
    ...getClaudeCodeCommandsOperation,
    handler: async (): Promise<ClaudeCommandsDto> => {
      const status = await source.status();
      if (!status.available) throw new NotFoundError();
      return { commands: status.commands };
    },
  };
}
