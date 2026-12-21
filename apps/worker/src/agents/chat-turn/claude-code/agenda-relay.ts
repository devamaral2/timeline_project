import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { MCP_BODY_LIMIT_BYTES } from "@repo/contracts/access-key";
import { idempotencyKeyOf } from "../../general-agent/capabilities/mcp-http";

/**
 * O MCP do app que o `claude` usa num turno quando ha o token por execucao (ADR 0061). O `claude` recebe os cabecalhos do MCP uma
 * vez, no comeco do turno, e o token vence antes de um turno longo acabar. Por isso ele fala com este repasse em `127.0.0.1`,
 * que poe em cada pedido o token daquela hora (o `fetch` recebido) e a chave de idempotencia da chamada. O token nunca chega ao
 * `claude`: o segredo dele e do turno e so abre este repasse, que fecha com o turno.
 */

export interface AgendaRelay {
  url: string;
  /** O segredo do turno: vai como `Authorization: Bearer`. */
  token: string;
  close(): Promise<void>;
}

export interface AgendaRelayOptions {
  /** O MCP do app pelo auth (`<AUTH_SERVICE_URL>/mcp`). */
  upstream: string;
  runId: string;
  /** O `fetch` que poe o token da execucao (`fetchWithRunCredential`). */
  fetch: typeof fetch;
}

/** O que o `claude` manda e o MCP precisa ler; a credencial e a chave de idempotencia sao do repasse. */
const FORWARDED = ["content-type", "accept", "user-agent", "mcp-protocol-version", "mcp-session-id", "x-braid-model-provider", "x-braid-model"];
const RETURNED = ["content-type", "mcp-session-id", "allow"];

/** O id que o Claude Code poe no `_meta` da chamada: o mesmo se ele a repetir. */
const TOOL_USE_ID = "claudecode/toolUseId";

async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MCP_BODY_LIMIT_BYTES) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A chave desta chamada de ferramenta (`<runId>:<id>`), ou nada quando o pedido nao chama ferramenta. */
function keyOf(body: string, runId: string): string | undefined {
  try {
    const message = JSON.parse(body) as { method?: unknown; params?: { _meta?: Record<string, unknown> } } | null;
    if (message?.method !== "tools/call") return undefined;
    const toolUseId = message.params?._meta?.[TOOL_USE_ID];
    return idempotencyKeyOf(runId, typeof toolUseId === "string" && toolUseId !== "" ? toolUseId : randomUUID());
  } catch {
    return undefined;
  }
}

export async function openAgendaRelay(options: AgendaRelayOptions): Promise<AgendaRelay> {
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  const closed = new AbortController();

  const answer = (response: ServerResponse, status: number, headers: Record<string, string> = {}) => response.writeHead(status, headers).end();

  const server = createServer((request, response) => {
    void (async () => {
      const given = Buffer.from(request.headers.authorization ?? "");
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return answer(response, 401);
      if (request.method !== "POST") return answer(response, 405, { allow: "POST" });
      const body = await readBody(request);
      if (body === undefined) return answer(response, 413);

      const headers = new Headers();
      for (const name of FORWARDED) {
        const value = request.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const key = keyOf(body, options.runId);
      if (key) headers.set("idempotency-key", key);

      const upstream = await options.fetch(options.upstream, { method: "POST", headers, body, signal: closed.signal });
      const returned: Record<string, string> = {};
      for (const name of RETURNED) {
        const value = upstream.headers.get(name);
        if (value !== null) returned[name] = value;
      }
      const content = Buffer.from(await upstream.arrayBuffer());
      response.writeHead(upstream.status, returned).end(content);
    })().catch(() => {
      if (response.headersSent) response.destroy();
      else answer(response, 502);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        closed.abort();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
