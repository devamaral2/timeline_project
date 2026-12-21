import { COMPUTER_SCREEN_PATH } from "@repo/contracts/computer-screen";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { GetComputerScreenUseCase } from "./get-computer-screen.usecase";

export const getComputerScreenOperation = {
  method: "GET",
  path: COMPUTER_SCREEN_PATH,
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** `GET /api/computer/screen`: como esta a tela do computador de quem pede (ADR 0065). O WebSocket do mesmo caminho a mostra. */
export function getComputerScreenRoute(useCase: GetComputerScreenUseCase): ApiRoute {
  return { ...getComputerScreenOperation, handler: ({ actor }) => useCase.execute(actor.userId) };
}
