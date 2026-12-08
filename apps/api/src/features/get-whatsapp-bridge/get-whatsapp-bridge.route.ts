import { assertBridgeOwner, describeBridge, type WhatsAppBridgeControl } from "../../api-core/whatsapp/whatsapp-bridge-control";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";

export const getWhatsAppBridgeOperation = {
  method: "GET",
  path: "/api/ai/whatsapp",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/ai/whatsapp`: o estado da ponte do WhatsApp (ADR 0038) e, enquanto ela pede o pareamento, o QR code. So o
 * dono acessa. Com a ponte desligada neste ambiente, `{ enabled: false }`.
 */
export function getWhatsAppBridgeRoute(bridge: WhatsAppBridgeControl | undefined, renderQr: (qr: string) => Promise<string>): ApiRoute {
  return {
    ...getWhatsAppBridgeOperation,
    handler: ({ actor }) => {
      assertBridgeOwner(actor);
      return describeBridge(bridge, renderQr);
    },
  };
}
