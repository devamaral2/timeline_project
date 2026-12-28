import type { AgentsStore } from "@repo/agents/store";
import {
  ConnectionRejectedError,
  type ConnectionsRequest,
  type ConnectionsResponse,
  composioHttpStatus,
  runConnectionsRequest,
  type SealedCredentials,
  sealedCredentialsName,
} from "@repo/connections";
import type { LogSink } from "@repo/runtime";
import { openSecret, type VaultKeyring } from "@repo/vault/open";
import type { WorkerFeature } from "../../runtime/worker-runtime";
import { type OpenRunKeys, VaultKeyRefusedError } from "../run-keys/run-keys";
import type { PersonGateways } from "./person-gateways";

export const DEFAULT_CONNECTIONS_POLL_MS = 100;
/** Quantos pedidos ao mesmo tempo: fora da fila de jobs, um turno longo do chat nao segura a tela Conexoes. */
const CONCURRENCY = 8;
/** O pedido que a API nao leu (ela caiu no meio) sai depois disto. */
const ABANDONED_MS = 5 * 60_000;
const SWEEP_EVERY_MS = 60_000;

export interface ConnectionsFeatureOptions {
  requests: AgentsStore["composioRequests"];
  openKeys: OpenRunKeys;
  gateways: PersonGateways;
  /** Abre os dados de uma conta por chave, que a API cifrou antes de gravar o pedido. */
  keyring?: VaultKeyring;
  logger: LogSink;
  pollMs?: number;
}

const NOT_CONFIGURED: ConnectionsResponse = { ok: false, reason: "not_configured" };

/**
 * Atende os pedidos da API ao Composio (#476): a chave e a do vault de quem pediu (porta `run-keys`), lida para o pedido e
 * esquecida logo depois. Sem chave, ou com ela recusada, a resposta diz que o Composio nao esta configurado para a pessoa. Os
 * dados de uma conta por chave tem a mesma vida: abertos aqui, entregues ao Composio e esquecidos.
 */
export function createConnectionsFeature(options: ConnectionsFeatureOptions): WorkerFeature {
  const { requests, openKeys, gateways, keyring, logger } = options;
  const running = new Set<Promise<void>>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking: Promise<void> | undefined;
  let sweptAt = 0;

  function openCredentials(userId: string, toolkit: string, sealed: SealedCredentials): Record<string, string> {
    if (!keyring) throw new Error("o vault nao esta configurado");
    const value = openSecret(keyring, { userId, name: sealedCredentialsName(toolkit) }, {
      keyVersion: sealed.keyVersion,
      enc: Buffer.from(sealed.enc, "base64"),
      ciphertext: Buffer.from(sealed.ciphertext, "base64"),
    });
    return JSON.parse(value) as Record<string, string>;
  }

  async function answer(userId: string, request: ConnectionsRequest): Promise<ConnectionsResponse> {
    const keys = openKeys({ userId });
    try {
      const key = await keys.get("composio");
      if (!key) return NOT_CONFIGURED;
      try {
        const value = await runConnectionsRequest(gateways(userId, key), userId, request, (toolkit, sealed) => {
          const credentials = openCredentials(userId, toolkit, sealed);
          // Antes de qualquer ida ao Composio: o erro dele pode repetir o que recebeu.
          for (const secret of Object.values(credentials)) keys.hide(secret.trim());
          return credentials;
        });
        return { ok: true, value: keys.mask.deep(value) };
      } catch (error) {
        if (error instanceof ConnectionRejectedError) {
          logger.warn(`composio: ${keys.mask.text(error.message)}`);
          return { ok: false, reason: "rejected" };
        }
        // So o 401 recusa a chave: o resto e passageiro ou de permissao de uma ferramenta.
        if (composioHttpStatus(error) === 401 && (await keys.refused("composio"))) return NOT_CONFIGURED;
        logger.warn(`composio: o pedido ${request.op} falhou: ${keys.mask.text(error instanceof Error ? error.message : String(error))}`);
        return { ok: false, reason: "failed" };
      }
    } catch (error) {
      if (error instanceof VaultKeyRefusedError) return NOT_CONFIGURED;
      logger.warn(`composio: o pedido ${request.op} falhou: ${keys.mask.text(error instanceof Error ? error.message : String(error))}`);
      return { ok: false, reason: "failed" };
    } finally {
      keys.dispose();
    }
  }

  async function round(): Promise<void> {
    const now = Date.now();
    if (now - sweptAt >= SWEEP_EVERY_MS) {
      sweptAt = now;
      await requests.removeOlderThan(new Date(now - ABANDONED_MS));
    }
    for (const pending of await requests.claim(CONCURRENCY - running.size)) {
      const work = answer(pending.userId, pending.request as ConnectionsRequest)
        .then((response) => requests.respond(pending.id, response))
        .catch((error: unknown) => logger.warn(`composio: a resposta nao foi gravada: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => running.delete(work));
      running.add(work);
    }
  }

  const tick = (): void => {
    ticking ??= round()
      .catch((error: unknown) => logger.warn(`composio: a rodada falhou: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        ticking = undefined;
      });
  };

  return {
    name: "connections",
    start() {
      timer = setInterval(tick, options.pollMs ?? DEFAULT_CONNECTIONS_POLL_MS);
      timer.unref();
      tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      await ticking;
      await Promise.all(running);
    },
  };
}
