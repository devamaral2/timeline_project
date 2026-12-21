import { COMPUTER_WAKE_PATH, type ComputerPowerState, computerWakeRequestSchema } from "@repo/contracts/computer-power";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import { parseRequest } from "../../../http/validation";
import { authenticatedActor } from "../../../server/guards";
import type { AuthRoute } from "../../../server/routes";
import { type ComputerSource, screenUseId, useComputer } from "../computer-power";

export interface ComputerPowerRouteDependencies {
  readonly computers: ComputerSource;
  readonly authorizationService: Pick<AuthorizationService, "execute">;
}

/**
 * Ligar o computador da propria pessoa (ADR 0064): quem e ela vem so da sessao, e a resposta nao leva endereco. A pagina repete o
 * pedido enquanto esta aberta.
 */
export function computerPowerRoutes(dependencies: ComputerPowerRouteDependencies): AuthRoute[] {
  return [
    {
      method: "POST",
      path: COMPUTER_WAKE_PATH,
      status: 200,
      authentication: "bearer",
      bodyLimit: 1024,
      handler: async (request, reply): Promise<ComputerPowerState> => {
        const actor = authenticatedActor(request);
        // O JWT sozinho nao basta: a sessao e a conta continuam ativas, e o papel deixa ver o agente.
        await dependencies.authorizationService.execute({ userId: actor.userId, sessionId: actor.sessionId, resource: "agent", action: "read" });
        const { retry } = parseRequest(computerWakeRequestSchema, request.body ?? {});
        const { address: _address, ...state } = await useComputer(dependencies.computers, {
          userId: actor.userId,
          useId: screenUseId(actor.sessionId),
          kind: "screen",
          retry,
        });
        reply.header("Cache-Control", "no-store");
        return state;
      },
    },
  ];
}
