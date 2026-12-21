import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { ACCESS_KEY_PREFIX, MCP_BODY_LIMIT_BYTES, MCP_PATH } from "@repo/contracts/access-key";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ApiClient, type RunCaller } from "./api-client";
import type { McpConfig } from "./config";
import { verifyRunToken } from "@repo/runtime/run-token";
import { registerTools } from "./tools";


function tokenMatches(presented: string | undefined, expected: string): boolean {
  if (!presented?.startsWith("Bearer ")) return false;
  const received = Buffer.from(presented.slice("Bearer ".length));
  const wanted = Buffer.from(expected);
  return received.length === wanted.length && timingSafeEqual(received, wanted);
}

/** O formato da chave que a API aceita no `Idempotency-Key` (a mesma regra dela). */
const IDEMPOTENCY_KEY_FORMAT = /^[A-Za-z0-9._:-]{1,128}$/;

type Caller = { kind: "owner" } | { kind: "access-key"; key: string } | { kind: "run"; run: RunCaller };

/**
 * Quem chama: o agente de uma pessoa, com a chave de acesso dela; o dono, com o `MCP_TOKEN`; ou uma execucao do agente geral,
 * com o token que o worker assinou para ela. A chave de acesso nao e conferida aqui (o MCP nao tem como): quem a confere e o
 * auth, na entrada do `/mcp` e de novo em cada chamada a API, que e a unica coisa que ela faz daqui.
 */
function authenticate(presented: string | undefined, config: McpConfig): Caller | undefined {
  if (tokenMatches(presented, config.MCP_TOKEN)) return { kind: "owner" };
  if (!presented?.startsWith("Bearer ")) return undefined;
  if (presented.startsWith(`Bearer ${ACCESS_KEY_PREFIX}`)) return { kind: "access-key", key: presented.slice("Bearer ".length) };
  const claims = verifyRunToken(presented.slice("Bearer ".length), config.AGENT_RUN_TOKEN_SECRET);
  return claims && { kind: "run", run: { userId: claims.userId, runId: claims.runId, ...(claims.projectId ? { projectId: claims.projectId } : {}) } };
}

/** Quantas `tools/call` a mensagem (ou o lote JSON-RPC) traz. */
const toolCallsIn = (body: unknown): number =>
  (Array.isArray(body) ? body : [body]).filter((message) => (message as { method?: unknown } | null)?.method === "tools/call").length;

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MCP_BODY_LIMIT_BYTES) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  return chunks.length === 0 ? undefined : JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * MCP por HTTP, sem estado: cada chamada monta o servidor e o transporte e os
 * descarta. So `POST /mcp` com o Bearer certo; `/health` e o unico caminho aberto.
 */
export function createMcpHttpServer(config: McpConfig, api = new ApiClient(config)): Server {
  return createServer(async (req, res) => {
    try {
      const path = (req.url ?? "").split("?")[0];
      if (req.method === "GET" && path === "/health") return reply(res, 200, { status: "ok" });
      if (path !== MCP_PATH) return reply(res, 404, { error: "not_found" });
      const caller = authenticate(req.headers.authorization, config);
      if (!caller) return reply(res, 401, { error: "unauthorized" });
      if (req.method !== "POST") {
        res.setHeader("allow", "POST");
        return reply(res, 405, { error: "method_not_allowed" });
      }

      const body = await readJson(req);
      let run: RunCaller | undefined;
      if (caller.kind === "run") {
        // Toda chamada de ferramenta da execucao leva a chave `<runId>:<toolCallId>`: sem ela, a retomada nao seria segura.
        const key = header(req, "idempotency-key");
        const valid = key !== undefined && IDEMPOTENCY_KEY_FORMAT.test(key) && key.startsWith(`${caller.run.runId}:`);
        const calls = toolCallsIn(body);
        if (calls > 0 && !valid) return reply(res, 400, { error: "idempotency_key_required" });
        // Uma chave por requisicao: duas chamadas num lote dividiriam a mesma, e a segunda devolveria o resultado da primeira (P12).
        if (calls > 1) return reply(res, 400, { error: "one_tool_call_per_request" });
        run = { ...caller.run, ...(valid ? { idempotencyKey: key } : {}) };
      }
      const server = new McpServer({ name: "braid", version: "0.1.0" });
      registerTools(server, api.forCaller(req.headers, run, caller.kind === "access-key" ? caller.key : undefined));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) reply(res, 400, { error: "bad_request" });
      else res.end();
    }
  });
}
