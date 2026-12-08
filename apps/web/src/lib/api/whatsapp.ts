import type { WhatsAppBridgeDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/**
 * A ponte do WhatsApp (ADR 0038). Só o dono (`AGENT_OWNER_USER_ID`) acessa: para quem não é, cada função falha com
 * `ApiRequestError` de tipo `forbidden`.
 */

/** Rota que cada função desta área chama, no formato do catálogo da API. `route-coverage.test.ts` confere. */
export const whatsappRoutes = {
  getWhatsAppBridge: "GET /api/ai/whatsapp",
  restartWhatsAppPairing: "POST /api/ai/whatsapp/pairing",
} as const;

/** O estado da ponte e, enquanto ela pede o pareamento, o QR code (desenhado em SVG). */
export function getWhatsAppBridge(): Promise<WhatsAppBridgeDto> {
  return apiRequest<WhatsAppBridgeDto>("GET", "/api/ai/whatsapp");
}

/** Apaga a sessão guardada e pede um QR novo; o QR chega em `getWhatsAppBridge`. */
export function restartWhatsAppPairing(): Promise<WhatsAppBridgeDto> {
  return apiRequest<WhatsAppBridgeDto>("POST", "/api/ai/whatsapp/pairing");
}
