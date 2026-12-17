import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface AgentServiceOptions {
  host?: string;
  /** 0 escolhe uma porta livre (testes). */
  port?: number;
}

export interface AgentService {
  /** Comeca a atender; devolve a porta em uso. */
  listen(): Promise<number>;
  /** Fecha as conexoes abertas e o servidor. */
  close(): Promise<void>;
  readonly server: Server;
}

/**
 * O servico do box (ADR 0050, opcao B): so `GET /health` por enquanto. O laco do agente (modelo, papeis, MCPs, skills) mora no
 * worker; o box ficara so com as ferramentas do coder (arquivos e shell, `src/workspace`), que os tickets seguintes expoem aqui.
 * O WebSocket que levava a execucao inteira ao servico deixou de existir deste lado.
 */
export function createAgentService(options: AgentServiceOptions = {}): AgentService {
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }
    response.writeHead(404).end();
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
