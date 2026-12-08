import type { WhatsAppBridgeDto } from "@repo/contracts";
import { ForbiddenError } from "../../common/http-errors";
import { getServerEnv } from "../../config/env";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { WhatsAppBridgeSnapshot } from "./whatsapp-bridge";

/** O que as rotas do dono usam da ponte: ler o estado e recomecar o pareamento. */
export interface WhatsAppBridgeControl {
  snapshot(): WhatsAppBridgeSnapshot;
  restartPairing(): Promise<void>;
}

/** So o dono das integracoes, definido em `AGENT_OWNER_USER_ID`, ve a ponte e a pareia; sem a variavel, ninguem. */
export function assertBridgeOwner(actor: AuthenticatedUser): void {
  const owner = getServerEnv().AGENT_OWNER_USER_ID;
  if (!owner || actor.userId !== owner) throw new ForbiddenError("Só o dono acessa a ponte do WhatsApp.");
}

/** O estado da ponte como o dono o ve; o QR vai desenhado (`renderQr`, quando dado) e so enquanto a ponte o pede. */
export async function describeBridge(
  bridge: WhatsAppBridgeControl | undefined,
  renderQr?: (qr: string) => Promise<string>,
): Promise<WhatsAppBridgeDto> {
  if (!bridge) return { enabled: false };
  const snapshot = bridge.snapshot();
  return {
    enabled: true,
    status: snapshot.status,
    since: snapshot.since.toISOString(),
    ...(snapshot.reason ? { reason: snapshot.reason } : {}),
    ...(renderQr && snapshot.status === "awaiting_qr" && snapshot.qr ? { qrSvg: await renderQr(snapshot.qr) } : {}),
  };
}
