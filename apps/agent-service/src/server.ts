import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { SERVICE_RUNS_PATH } from "@repo/agents/service-protocol";
import { WebSocketServer } from "ws";
import { loadRoleCatalog } from "./roles/catalog";
import { assertRoleSkills } from "./skills/role-skills";
import { loadSkillCatalog } from "./skills/skills";
import { handleRunSocket, type SessionOptions } from "./session";

export interface AgentServiceOptions extends SessionOptions {
  /** O Bearer que o worker apresenta (`AGENT_SERVICE_TOKEN`). */
  token: string;
  host?: string;
  /** 0 escolhe uma porta livre (testes). */
  port?: number;
}

export interface AgentService {
  /** Comeca a atender; devolve a porta em uso. */
  listen(): Promise<number>;
  /** Derruba as conexoes abertas sem `end`: as execucoes param e o worker as trata como queda do servico. */
  dropConnections(): void;
  /** Fecha as conexoes abertas (como `dropConnections`) e o servidor. */
  close(): Promise<void>;
  readonly server: Server;
}

/** O WebSocket de uma execucao pode levar a transcricao inteira no `start`. */
const MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;
/** O servico confere de tempos em tempos que o worker ainda responde; sem resposta, a execucao e abortada. */
const KEEPALIVE_MS = 15_000;

function bearerMatches(header: string | undefined, token: string): boolean {
  const presented = /^Bearer (.+)$/.exec(header ?? "")?.[1];
  if (presented === undefined) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function reject(socket: Duplex, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * O servico do agente (ADR 0050): `GET /health` e o WebSocket `GET /v1/runs`, autenticado pelo Bearer
 * `AGENT_SERVICE_TOKEN`. Cada conexao e uma execucao (`handleRunSocket`); o servico nao guarda nada entre elas.
 */
export function createAgentService(options: AgentServiceOptions): AgentService {
  // Os papeis e as skills sao lidos uma vez, na partida: um arquivo de instrucoes que falta, uma skill invalida ou uma skill de codigo
  // num papel sem `workspace` derrubam o servico, nao a primeira execucao.
  const roles = options.roles ?? loadRoleCatalog();
  const skills = options.skills ?? loadSkillCatalog();
  assertRoleSkills(roles, skills);
  if (options.roleEnvironment?.workspace && !options.workspace) {
    throw new Error("The service runs in the box (AGENT_SERVICE_SANDBOX=container) but has no workspace configured (WORKSPACE_ROOT)");
  }
  const session: SessionOptions = { ...options, roles, skills };
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404).end();
  });

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(request.url ?? "/", "http://service").pathname;
    if (path !== SERVICE_RUNS_PATH) return reject(socket, 404, "Not Found");
    if (!bearerMatches(request.headers.authorization, options.token)) return reject(socket, 401, "Unauthorized");
    sockets.handleUpgrade(request, socket, head, (ws) => {
      let alive = true;
      ws.on("pong", () => {
        alive = true;
      });
      const keepalive = setInterval(() => {
        if (!alive) return ws.terminate();
        alive = false;
        ws.ping();
      }, KEEPALIVE_MS);
      keepalive.unref();
      ws.on("close", () => clearInterval(keepalive));
      handleRunSocket(ws, session);
    });
  });

  const dropConnections = () => {
    for (const client of sockets.clients) client.terminate();
  };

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
    dropConnections,
    close: () =>
      new Promise<void>((resolve) => {
        dropConnections();
        sockets.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
