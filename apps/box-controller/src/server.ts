import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type AuthPublicKeys, BOX_REQUEST_HEADER, verifyAuthBoxRequest } from "@repo/runtime/auth-box-request";
import { userBoxId } from "@repo/runtime/user-box";
import type { ComputerHost } from "./computer-host";

export interface BoxControllerServerOptions {
  host?: string;
  port?: number;
  /** As chaves publicas do auth, para conferir o pedido que ele assina (ADR 0061). Sem elas nada e aceito. */
  authKeys?: AuthPublicKeys;
  /** O lugar onde os computadores rodam (ADR 0064). */
  computers: ComputerHost;
  /** A revisao da configuracao dos computadores, no `/health`. */
  revision: string;
  log?: (message: string) => void;
}

const MAX_BODY_BYTES = 4 * 1024;
/** O id do usuario como o auth o grava: texto curto, sem quebra de linha nem caractere de controle. */
const USER_ID = /^[\x21-\x7e]{1,128}$/;

/** Cada operacao do contrato e o que ela responde. */
type Operation = (computers: ComputerHost, userId: string) => Promise<object | void>;
const OPERATIONS = new Map<string, Operation>([
  ["ensure", (computers, userId) => computers.ensure(userId)],
  ["wake", (computers, userId) => computers.wake(userId)],
  ["pause", (computers, userId) => computers.pause(userId)],
  ["delete", (computers, userId) => computers.delete(userId)],
  ["address", async (computers, userId) => ({ address: (await computers.address(userId)) ?? null })],
]);

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * O controlador dos boxes por HTTP (ADR 0057 e 0064): `POST /v1/boxes/<operacao> {userId}` faz uma das cinco operacoes do contrato no
 * computador daquela pessoa (`ensure`, `wake`, `pause`, `delete`, `address`); `GET /health` e aberto e diz a revisao da configuracao
 * dos computadores. Nao lista computadores e nao devolve o segredo de nenhum.
 *
 * Quem pede e o auth, com o pedido que ele assina em `x-braid-box-request` (ADR 0061): ele tem de valer e cobrir a operacao do caminho
 * e a pessoa do corpo, senao nada acontece, qualquer que seja o `Authorization`.
 */
export function createBoxControllerServer(options: BoxControllerServerOptions): { server: Server; listen(): Promise<number>; close(): Promise<void> } {
  const server = createServer(async (req, res) => {
    const path = (req.url ?? "").split("?")[0] as string;
    let operation: string | undefined;
    try {
      if (req.method === "GET" && path === "/health") return reply(res, 200, { ok: true, revision: options.revision });
      operation = /^\/v1\/boxes\/([a-z]+)$/.exec(path)?.[1];
      const run = OPERATIONS.get(operation ?? "");
      if (!run) return reply(res, 404, { error: "not_found" });
      const header = req.headers[BOX_REQUEST_HEADER];
      if (!options.authKeys || typeof header !== "string") return reply(res, 401, { error: "unauthorized" });
      const signed = await verifyAuthBoxRequest(header, { keys: options.authKeys });
      if (!signed) return reply(res, 401, { error: "unauthorized" });
      if (signed.operation !== operation) return reply(res, 403, { error: "not_what_was_signed" });
      if (req.method !== "POST") return reply(res, 405, { error: "method_not_allowed" });
      let body: { userId?: unknown } | null;
      try {
        body = (await readBody(req)) as { userId?: unknown } | null;
      } catch {
        return reply(res, 400, { error: "bad_request" });
      }
      const userId = body?.userId;
      if (typeof userId !== "string" || !USER_ID.test(userId)) return reply(res, 400, { error: "invalid_user_id" });
      if (signed && signed.userId !== userId) return reply(res, 403, { error: "not_what_was_signed" });
      const result = await run(options.computers, userId);
      options.log?.(`[box-controller] ${operation} ${userBoxId(userId)}`);
      return reply(res, 200, { ok: true, ...result });
    } catch (error) {
      options.log?.(`[box-controller] ${operation} falhou: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) reply(res, 502, { error: "computer_host_failed" });
    }
  });
  return {
    server,
    listen: () =>
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => {
          server.off("error", reject);
          resolve((server.address() as AddressInfo).port);
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
