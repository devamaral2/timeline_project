import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { BoxState } from "./manifests";
import type { EnsuredBox } from "./provisioner";

export interface BoxControllerServerOptions {
  host?: string;
  port?: number;
  /** `BOX_CONTROLLER_TOKEN`: so quem o tem (o auth) pede box. */
  token: string;
  ensure(userId: string, state: BoxState): Promise<EnsuredBox>;
  log?: (message: string) => void;
}

const MAX_BODY_BYTES = 4 * 1024;
/** O id do usuario como o auth o grava: texto curto, sem quebra de linha nem caractere de controle. */
const USER_ID = /^[\x21-\x7e]{1,128}$/;

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function sameToken(presented: string | undefined, expected: string): boolean {
  if (!presented?.startsWith("Bearer ")) return false;
  const given = Buffer.from(presented.slice("Bearer ".length));
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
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
 * O controlador dos boxes por HTTP (ADR 0057): `POST /v1/boxes {userId, state?}` com o Bearer do auth garante o box daquele usuario
 * no ar (`running`, o padrao) ou pausado (`paused`) e devolve o nome, o endereco e o estado; `GET /health` e aberto. Nao lista, nao apaga e nao devolve o segredo de box nenhum.
 */
export function createBoxControllerServer(options: BoxControllerServerOptions): { server: Server; listen(): Promise<number>; close(): Promise<void> } {
  const server = createServer(async (req, res) => {
    const path = (req.url ?? "").split("?")[0];
    try {
      if (req.method === "GET" && path === "/health") return reply(res, 200, { ok: true });
      if (path !== "/v1/boxes") return reply(res, 404, { error: "not_found" });
      if (!sameToken(req.headers.authorization, options.token)) return reply(res, 401, { error: "unauthorized" });
      if (req.method !== "POST") return reply(res, 405, { error: "method_not_allowed" });
      let body: { userId?: unknown; state?: unknown } | null;
      try {
        body = (await readBody(req)) as { userId?: unknown; state?: unknown } | null;
      } catch {
        return reply(res, 400, { error: "bad_request" });
      }
      const userId = body?.userId;
      if (typeof userId !== "string" || !USER_ID.test(userId)) return reply(res, 400, { error: "invalid_user_id" });
      const state = body?.state ?? "running";
      if (state !== "running" && state !== "paused") return reply(res, 400, { error: "invalid_state" });
      const box = await options.ensure(userId, state);
      options.log?.(`[box-controller] box ${box.boxId} ${state === "paused" ? "pausado" : "no ar"}`);
      return reply(res, 200, { ok: true, boxId: box.boxId, url: box.url, state: box.state });
    } catch (error) {
      options.log?.(`[box-controller] falhou: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) reply(res, 502, { error: "provision_failed" });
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
