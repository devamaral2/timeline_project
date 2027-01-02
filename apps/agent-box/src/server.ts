import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse, STATUS_CODES } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { AuthRunClaims } from "@repo/runtime/auth-run-token";
import { verifyScreenToken } from "@repo/runtime/screen-token";
import { userBoxId } from "@repo/runtime/user-box";
import type { Box } from "./box/box";
import { type BoxCredentialOptions, checkCredential } from "./credential";
import { ScreenViewers, type ViewersOptions } from "./screen/viewers";

export const MCP_PATH = "/mcp";
/** A tela do computador: o estado (`GET`) e a conexao de leitura (WebSocket), so com a credencial da tela. */
export const SCREEN_PATH = "/v1/screen";
/** O maior corpo que uma requisicao leva: um `write` de um arquivo grande cabe, um despejo sem fim nao. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;
/** O formato da chave que o `apps/mcp` e a API aceitam no `idempotency-key` (a mesma regra). */
const IDEMPOTENCY_KEY_FORMAT = /^[A-Za-z0-9._:-]{1,128}$/;

/** A credencial (`authKeys`, `ownerUserId`, `now`) e a de `./credential`. */
export interface AgentBoxOptions extends BoxCredentialOptions {
  host?: string;
  /** 0 escolhe uma porta livre (testes). */
  port?: number;
  /**
   * O que atende o MCP e as rotas de controle. Sem ele (fora de um container, sem `AGENT_BOX_ALLOW_HOST=1`) o box so responde
   * `GET /health`: arquivos e shell do host do dono nunca vao a um coder.
   */
  box?: Box;
  /**
   * A tela para ver (ADR 0065). Sem ela (modo local, ou box sem tela), `/v1/screen` nao existe. Quem abre traz a credencial da tela
   * que o auth assina, conferida com as `authKeys`: sem elas ninguem a ve.
   */
  viewer?: ViewersOptions & {
    status(): "starting" | "ready";
  };
}

export interface AgentBox {
  /** Comeca a atender; devolve a porta em uso. */
  listen(): Promise<number>;
  /** Fecha as conexoes abertas e o servidor. */
  close(): Promise<void>;
  readonly server: HttpServer;
}

const header = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

function reply(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) res.writeHead(status).end();
  else res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Quantas `tools/call` a mensagem (ou o lote JSON-RPC) traz. */
const toolCallsIn = (body: unknown): number => (Array.isArray(body) ? body : [body]).filter((message) => (message as { method?: unknown } | null)?.method === "tools/call").length;

/**
 * O box do coder (ADR 0050): um servidor MCP por HTTP (`POST /mcp`, streamable HTTP, sem sessao) com as ferramentas de arquivo e
 * shell, mais as rotas de controle da execucao (`/v1/runs/self/*`) e `GET /v1/workspace/instructions`. Todas pedem um token por
 * execucao (`Authorization: Bearer`, ver `./credential`); so `GET /health` e aberto. O projeto, a execucao e o papel vem do token.
 */
export function createAgentBox(options: AgentBoxOptions = {}): AgentBox {
  const { box } = options;
  const now = options.now ?? Date.now;
  const viewer = options.viewer;
  const viewers = viewer ? new ScreenViewers({ control: box?.control, ...viewer }) : undefined;

  /** Quem pode ver a tela: o dono deste computador, com a credencial da tela. O status da recusa, ou nada quando pode. */
  async function screenRefusal(req: IncomingMessage): Promise<401 | 403 | undefined> {
    const presented = header(req, "authorization");
    const claims = presented?.startsWith("Bearer ") && options.authKeys ? await verifyScreenToken(presented.slice("Bearer ".length), { keys: options.authKeys, now: now() }) : undefined;
    const owner = options.ownerUserId;
    if (!claims || !owner) return 401;
    return claims.userId === owner && claims.computerId === userBoxId(owner) ? undefined : 403;
  }

  /** Quem chama (`./credential`). Responde 401 ou 403 e devolve `undefined` quando nao vale. */
  async function authenticate(req: IncomingMessage, res: ServerResponse): Promise<AuthRunClaims | undefined> {
    const credential = await checkCredential(header(req, "authorization"), options);
    if ("claims" in credential) return credential.claims;
    return void reply(res, credential.status, credential.body);
  }

  async function handleMcp(box: Box, req: IncomingMessage, res: ServerResponse, claims: AuthRunClaims): Promise<void> {
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return reply(res, 405, { error: "method_not_allowed" });
    }
    const body = await readJson(req);
    const key = header(req, "idempotency-key");
    if (key !== undefined && !(IDEMPOTENCY_KEY_FORMAT.test(key) && key.startsWith(`${claims.runId}:`))) return reply(res, 400, { error: "invalid_idempotency_key" });
    // Uma chave por requisicao: duas chamadas num lote dividiriam a mesma, e a segunda devolveria o resultado da primeira.
    if (key !== undefined && toolCallsIn(body) > 1) return reply(res, 400, { error: "one_tool_call_per_request" });

    const server = new McpServer({ name: "braid-agent-box", version: "0.1.0" }, { capabilities: { tools: {} }, instructions: box.instructions });
    server.onerror = () => {};
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: (await box.toolDefinitions()).map(({ name, description, parameters }) => ({ name, description, inputSchema: { type: "object" as const, ...parameters } })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      // O sinal da requisicao (`extra.signal`) nao entra: a chamada pertence ao box, e a conexao fechada nao a aborta.
      const result = await box.callTool({ runId: claims.runId, projectId: claims.projectId, name: request.params.name, args: request.params.arguments, ...(key ? { key } : {}) });
      return result.isError ? { content: result.content, isError: true } : { content: result.content };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  const server = createServer(async (req, res) => {
    try {
      const path = (req.url ?? "").split("?")[0];
      if (req.method === "GET" && path === "/health") {
        // Com tela, o `/health` diz se ela ja esta pronta. Continua 200: uma sessao grafica caida volta sozinha, sem reiniciar o box.
        const screen = box?.screenStatus();
        return reply(res, 200, { ok: true, ...(screen ? { screen } : {}) });
      }
      if (viewer && path === SCREEN_PATH) {
        const refused = await screenRefusal(req);
        if (refused) return reply(res, refused, { error: refused === 401 ? "unauthorized" : "not_the_owner" });
        if (req.method !== "GET") return reply(res, 405, { error: "method_not_allowed" });
        return reply(res, 200, { screen: viewer.status() });
      }
      if (!box) return reply(res, 404);

      const routes = ["/mcp", "/v1/runs/self/screen", "/v1/runs/self/cancel", "/v1/runs/self/release", "/v1/workspace/instructions"];
      if (!path || !routes.includes(path)) return reply(res, 404);
      const claims = await authenticate(req, res);
      if (!claims) return;

      if (path === MCP_PATH) return await handleMcp(box, req, res, claims);
      if (path === "/v1/workspace/instructions") {
        if (req.method !== "GET") return reply(res, 405, { error: "method_not_allowed" });
        const instructions = await box.repositoryInstructions(claims.projectId, new URL(req.url ?? "", "http://box").searchParams.getAll("known"));
        return instructions ? reply(res, 200, instructions) : reply(res, 204);
      }
      if (path === "/v1/runs/self/screen") {
        if (req.method !== "GET") return reply(res, 405, { error: "method_not_allowed" });
        // O worker pergunta enquanto uma ferramenta da tela esta no ar: e assim que a conversa diz que o agente espera a pessoa.
        return reply(res, 200, { waiting: box.screenWaiting(claims.runId) });
      }
      if (req.method !== "POST") return reply(res, 405, { error: "method_not_allowed" });
      if (path === "/v1/runs/self/cancel") return reply(res, 200, { ok: true, ...(await box.cancelRun(claims.runId, claims.projectId)) });
      return reply(res, 200, { ok: true, ...(await box.releaseRun(claims.runId, claims.projectId)) });
    } catch {
      if (!res.headersSent) reply(res, 400, { error: "bad_request" });
      else res.end();
    }
  });

  if (viewers) {
    server.on("upgrade", (req, socket, head) => {
      socket.on("error", () => socket.destroy());
      void (async () => {
        const refused = (req.url ?? "").split("?")[0] === SCREEN_PATH ? await screenRefusal(req) : 404;
        if (refused) return void socket.end(`HTTP/1.1 ${refused} ${STATUS_CODES[refused]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
        // Quem desistiu enquanto as chaves eram buscadas nao vira um espectador.
        if (!socket.destroyed) viewers.accept(req, socket, head);
      })().catch(() => socket.destroy());
    });
  }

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
        // A conexao que virou WebSocket sai da conta do servidor: e derrubada aqui.
        viewers?.close();
        server.closeAllConnections();
      }),
  };
}
