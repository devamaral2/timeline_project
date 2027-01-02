import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** SO PARA TESTES: um servidor MCP falso por HTTP (Streamable HTTP, respostas em JSON, sem sessao). */
export interface FakeHttpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  /** As anotacoes MCP da tool (`readOnlyHint`...). */
  annotations?: Record<string, unknown>;
  call(args: Record<string, unknown>): FakeHttpResult | Promise<FakeHttpResult>;
}

/** `error` responde o pedido com um erro do protocolo, no lugar do resultado. */
export type FakeHttpResult = { content: unknown[]; isError?: boolean } | { error: { code: number; message: string } };

export interface FakeHttpServer {
  url: string;
  /** Os cabecalhos de cada requisicao que chegou, na ordem. */
  headers: IncomingMessage["headers"][];
  /** Quantas vezes o `tools/list` foi chamado. */
  listCalls(): number;
  close(): Promise<void>;
}

export interface FakeHttpOptions {
  port?: number;
  /** O texto da rota `/v1/workspace/instructions`; a funcao recebe os arquivos que a execucao ja tem (`known`). */
  instructions?: string | ((known: string[]) => { text: string; files: string[] } | undefined);
  screenWaiting?: () => boolean;
  /** O servidor que confere a credencial: o status (401, 403...) com que recusa este pedido, ou nada para o aceitar. */
  deny?(headers: IncomingMessage["headers"], method: string): number | undefined;
}

/** `tools` pode depender de quem pede (os cabecalhos), como um servico em que cada conta ve as proprias ferramentas. */
export async function startFakeHttpMcp(
  tools: readonly FakeHttpTool[] | ((headers: IncomingMessage["headers"]) => readonly FakeHttpTool[]),
  options: FakeHttpOptions = {},
): Promise<FakeHttpServer> {
  const toolsOf = (sent: IncomingMessage["headers"]) => (typeof tools === "function" ? tools(sent) : tools);
  const headers: IncomingMessage["headers"][] = [];
  let listCalls = 0;
  const server: Server = createServer((request, response) => {
    headers.push(request.headers);
    // A rota do box com o `AGENTS.md` do repositorio, quando o falso faz de box.
    const url = new URL(request.url ?? "", "http://box");
    if (options.instructions !== undefined && request.method === "GET" && url.pathname === "/v1/workspace/instructions") {
      const { instructions } = options;
      const known = url.searchParams.getAll("known");
      const body = typeof instructions === "function" ? instructions(known) : known.includes("AGENTS.md") ? undefined : { text: instructions, files: ["AGENTS.md"] };
      if (!body) return void response.writeHead(204).end();
      return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ sections: [], listed: [], truncated: false, ...body }));
    }
    // A rota do box que diz se uma chamada da execucao espera a pessoa devolver a tela.
    if (options.screenWaiting && request.method === "GET" && request.url === "/v1/runs/self/screen") {
      return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ waiting: options.screenWaiting() }));
    }
    if (request.method !== "POST") return void response.writeHead(405).end();
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      // Um POST sem corpo (as rotas de controle de um box de verdade) nao e JSON-RPC: o falso o aceita sem fazer nada.
      if (body.trim() === "") return void response.writeHead(202).end();
      const message = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> } };
      if (message.id === undefined) return void response.writeHead(202).end();
      const denied = options.deny?.(request.headers, message.method);
      // Como um servico de verdade mal-comportado, o corpo do erro repete a credencial recebida.
      if (denied !== undefined) {
        return void response.writeHead(denied, { "content-type": "text/plain" }).end(`denied: ${String(request.headers.authorization ?? request.headers["x-api-key"])}`);
      }
      const reply = (result: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
      switch (message.method) {
        case "initialize":
          return reply({ protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake-http", version: "1.0.0" } });
        case "tools/list":
          listCalls += 1;
          return reply({ tools: toolsOf(request.headers).map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema ?? { type: "object", properties: {} }, ...(tool.annotations ? { annotations: tool.annotations } : {}) })) });
        case "tools/call": {
          const tool = toolsOf(request.headers).find((candidate) => candidate.name === message.params?.name);
          if (!tool) return reply({ content: [{ type: "text", text: "unknown tool" }], isError: true });
          return void Promise.resolve(tool.call(message.params?.arguments ?? {})).then((result) =>
            "error" in result
              ? response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: result.error }))
              : reply(result),
          );
        }
        case "ping":
          return reply({});
        default:
          return void response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    headers,
    listCalls: () => listCalls,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
