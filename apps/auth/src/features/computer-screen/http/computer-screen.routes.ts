import { COMPUTER_SCREEN_PATH, COMPUTER_SCREEN_TICKET_PATH, type ComputerScreenTicket } from "@repo/contracts/computer-screen";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import type { RuntimeEnv } from "../../../config/env";
import { authenticatedActor } from "../../../server/guards";
import type { AuthRoute } from "../../../server/routes";
import type { ScreenTickets } from "../screen-tickets";

export interface ComputerScreenRouteDependencies {
  readonly screenTickets: Pick<ScreenTickets, "issue">;
  readonly authorizationService: Pick<AuthorizationService, "execute">;
  readonly env: Pick<RuntimeEnv, "webAppUrl">;
}

/**
 * O bilhete da tela do proprio computador (ADR 0065). Quem e a pessoa vem so da sessao: o pedido nao tem corpo, nem parametro, nem
 * aceita outra credencial (link da agenda, chave de dispositivo, chave de acesso ou token de execucao nao sao um JWT de sessao).
 */
export function computerScreenRoutes(dependencies: ComputerScreenRouteDependencies): AuthRoute[] {
  return [
    {
      method: "POST",
      path: COMPUTER_SCREEN_TICKET_PATH,
      status: 201,
      authentication: "bearer",
      handler: async (request, reply): Promise<ComputerScreenTicket> => {
        const actor = authenticatedActor(request);
        // O JWT sozinho nao basta: a sessao e a conta continuam ativas, e o papel deixa ver o agente.
        await dependencies.authorizationService.execute({ userId: actor.userId, sessionId: actor.sessionId, resource: "agent", action: "read" });
        const { ticket, cookie } = dependencies.screenTickets.issue(actor);
        const secure = dependencies.env.webAppUrl.protocol === "https:" ? "; Secure" : "";
        reply.header("Set-Cookie", `${cookie.name}=${cookie.value}; Path=${COMPUTER_SCREEN_PATH}; Max-Age=${cookie.maxAgeSeconds}; HttpOnly; SameSite=Strict${secure}`);
        reply.header("Cache-Control", "no-store");
        return { ticket };
      },
    },
  ];
}
