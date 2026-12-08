/**
 * A ponte do WhatsApp (ADR 0038): a conexao Baileys so de leitura que guarda as conversas para o agente de WhatsApp ler.
 * So o dono das integracoes (`AGENT_OWNER_USER_ID`) a ve e a pareia.
 */

export type WhatsAppBridgeStatus = "connected" | "disconnected" | "awaiting_qr";

/**
 * Por que a ponte nao esta conectada: `logged_out` (o celular desligou o aparelho: precisa parear de novo),
 * `connection_lost` (a conexao caiu e a ponte tenta de novo sozinha) ou `other_instance` (outro processo da API tem a vez).
 */
export type WhatsAppBridgeReason = "logged_out" | "connection_lost" | "other_instance";

export interface WhatsAppBridgeDto {
  /** `false`: a ponte esta desligada neste ambiente (`WHATSAPP_BRIDGE`); nenhum outro campo vem. */
  enabled: boolean;
  status?: WhatsAppBridgeStatus;
  /** Desde quando a ponte esta neste estado (ISO-8601). */
  since?: string;
  reason?: WhatsAppBridgeReason;
  /** O QR code para ler em Aparelhos conectados do WhatsApp, como um SVG. So com `status: "awaiting_qr"`; muda a cada ~20 s. */
  qrSvg?: string;
}
