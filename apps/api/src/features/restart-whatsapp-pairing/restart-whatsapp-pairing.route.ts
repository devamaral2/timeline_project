import { ConflictError } from "../../common/http-errors";
import { assertBridgeOwner, describeBridge, type WhatsAppBridgeControl } from "../../api-core/whatsapp/whatsapp-bridge-control";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const restartWhatsAppPairingOperation = {
  method: "POST",
  path: "/api/ai/whatsapp/pairing",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `POST /api/ai/whatsapp/pairing`: apaga a sessao guardada e pede um QR novo. E o que o dono faz para parear pela
 * primeira vez de novo, ou quando a sessao ficou invalida. So o dono acessa; com a ponte desligada, 409. O QR chega em
 * `GET /api/ai/whatsapp`, que a tela consulta.
 */
export function restartWhatsAppPairingRoute(bridge: WhatsAppBridgeControl | undefined): ApiRoute {
  return {
    ...restartWhatsAppPairingOperation,
    handler: async ({ actor }) => {
      assertBridgeOwner(actor);
      if (!bridge) throw new ConflictError("A ponte do WhatsApp está desligada neste ambiente (WHATSAPP_BRIDGE).");
      await bridge.restartPairing();
      return describeBridge(bridge);
    },
  };
}
