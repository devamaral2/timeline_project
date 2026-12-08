import { hostname } from "node:os";
import { ulid } from "ulid";
import type { CreateTaskInput } from "@repo/contracts";
import { TaskBridgeAlerts } from "../api-core/whatsapp/task-bridge-alerts";
import { WhatsAppBridge, type BridgeScheduler, type WhatsAppSocketFactory } from "../api-core/whatsapp/whatsapp-bridge";
import type { WhatsAppReader } from "../api-core/whatsapp/whatsapp-reader";
import type { LogSink } from "../common/logger";
import type { ServerEnv } from "../config/env";
import type { AuthenticatedUser } from "../http/request-identity/authenticated-user";
import { SqliteBridgeLedger } from "../infrastructure/persistence/whatsapp/sqlite-bridge-ledger";
import { SqliteWhatsAppAuthStore } from "../infrastructure/persistence/whatsapp/sqlite-whatsapp-auth-store";
import { SqliteWhatsAppStore } from "../infrastructure/persistence/whatsapp/sqlite-whatsapp-store";
import type { Db } from "../infrastructure/persistence/shared/tx";
import { BaileysSocketFactory } from "../infrastructure/whatsapp/baileys-socket-factory";
import { renderQrSvg } from "../infrastructure/whatsapp/qr-svg";

const DAY_MS = 24 * 60 * 60 * 1000;

const systemScheduler: BridgeScheduler = {
  now: () => new Date(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

export interface WhatsAppWiring {
  /** A porta de leitura das conversas guardadas (ADR 0038). Existe mesmo com a ponte desligada: le o que ja foi guardado. */
  reader: WhatsAppReader;
  /** A ponte, so com `WHATSAPP_BRIDGE=on`. */
  bridge: WhatsAppBridge | undefined;
  renderQr(qr: string): Promise<string>;
  /** O que o lifecycle liga e desliga; `undefined` com a ponte desligada. */
  resource: { start(): void; stop(): Promise<void> } | undefined;
}

/** A ponte do WhatsApp e a porta de leitura, montadas uma vez no composition root. */
export function createWhatsApp(input: {
  database: Db;
  env: ServerEnv;
  createTask: { execute(input: CreateTaskInput, actor: AuthenticatedUser): Promise<{ taskId: string }> };
  logger: LogSink;
  /** O soquete: o da Baileys, ou o que o teste conduz. */
  socketFactory?: WhatsAppSocketFactory;
}): WhatsAppWiring {
  const store = new SqliteWhatsAppStore(input.database);
  if (input.env.WHATSAPP_BRIDGE !== "on") return { reader: store, bridge: undefined, renderQr: renderQrSvg, resource: undefined };

  const bridge = new WhatsAppBridge({
    factory: input.socketFactory ?? new BaileysSocketFactory(new SqliteWhatsAppAuthStore(input.database), input.logger),
    messages: store,
    ledger: new SqliteBridgeLedger(input.database),
    alerts: new TaskBridgeAlerts(input.createTask, () => input.env.AGENT_OWNER_USER_ID),
    scheduler: systemScheduler,
    holderId: `${hostname()}:${process.pid}:${ulid()}`,
    logger: { warn: (message) => input.logger.warn(message) },
    retentionMs: input.env.WHATSAPP_RETENTION_DAYS * DAY_MS,
  });
  return {
    reader: store,
    bridge,
    renderQr: renderQrSvg,
    resource: {
      start: () => {
        bridge.start().catch((error: unknown) => input.logger.warn(`WhatsApp bridge could not start: ${error instanceof Error ? error.message : String(error)}`));
      },
      stop: () => bridge.stop(),
    },
  };
}
