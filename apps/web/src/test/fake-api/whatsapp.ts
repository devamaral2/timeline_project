import type { WhatsAppBridgeDto } from "@repo/contracts";
import { z } from "zod";
import type { FakeArea } from ".";

/**
 * Área da ponte do WhatsApp (`GET /api/ai/whatsapp` e `POST /api/ai/whatsapp/pairing`). Só o dono acessa; para quem
 * não é, as duas rotas respondem 403. O teste escolhe: `whatsappArea({ owner: true, bridge })`.
 */

const bridgeSchema = z.object({
  enabled: z.boolean(),
  status: z.enum(["connected", "disconnected", "awaiting_qr"]).optional(),
  since: z.iso.datetime().optional(),
  reason: z.enum(["logged_out", "connection_lost", "other_instance"]).optional(),
  qrSvg: z.string().optional(),
});

const SINCE = "2026-12-08T12:00:00.000Z";

export const QR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="1" height="1"/></svg>';

export function whatsappArea({ owner, bridge = { enabled: true, status: "connected", since: SINCE } }: { owner: boolean; bridge?: WhatsAppBridgeDto }): FakeArea {
  let current = bridge;
  return {
    name: "whatsapp",
    routes: [
      {
        method: "GET",
        path: "/api/ai/whatsapp",
        output: bridgeSchema,
        handle: () => (owner ? { status: 200, body: current } : { status: 403 }),
      },
      {
        method: "POST",
        path: "/api/ai/whatsapp/pairing",
        output: bridgeSchema,
        handle: () => {
          if (!owner) return { status: 403 };
          if (!current.enabled) return { status: 409 };
          // Apagada a sessão, a ponte pede o QR.
          current = { enabled: true, status: "awaiting_qr", since: SINCE, qrSvg: QR_SVG };
          return { status: 200, body: { enabled: true, status: "disconnected", since: SINCE } };
        },
      },
    ],
  };
}
