import { createHash } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LocalChatReport, MachineModelSpec, MachineOrder, MachineReport, MachineRequestToFulfil } from "@repo/contracts";

export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

export async function temporaryFolder(): Promise<{ path: string; remove: () => Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), "candeia-modelos-"));
  return { path, remove: () => rm(path, { recursive: true, force: true }) };
}

export async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const bodyOf = async <T>(request: IncomingMessage): Promise<T> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
};

/** O servidor do Candeia como o programa o ve: guarda o que chega e entrega os pedidos e as ordens que o teste poe. */
export class FakeCandeia {
  reports: MachineReport[] = [];
  turns: { sessionId: string; report: LocalChatReport }[] = [];
  requests: MachineRequestToFulfil[] = [];
  orders: MachineOrder[] = [];
  accepted: number[] = [];
  refuse = false;
  private waiting: ServerResponse[] = [];

  constructor(readonly url: string, readonly close: () => Promise<void>) {}

  static async start(key: string, machineId: string): Promise<FakeCandeia> {
    const started: { fake?: FakeCandeia } = {};
    const { url, close } = await listen((request, response) => void started.fake?.answer(request, response, key, `/api/local-models/${machineId}`));
    started.fake = new FakeCandeia(url, close);
    return started.fake;
  }

  order(order: MachineOrder): void {
    this.orders.push(order);
    for (const response of this.waiting.splice(0)) this.deliver(response);
  }

  get last(): MachineReport | undefined {
    return this.reports.at(-1);
  }

  private deliver(response: ServerResponse): void {
    const pending = this.orders.filter(({ id }) => !this.accepted.includes(id));
    response.end(pending.map((order) => `id: ${order.id}\ndata: ${JSON.stringify(order)}\n\n`).join(""));
  }

  private async answer(request: IncomingMessage, response: ServerResponse, key: string, base: string): Promise<void> {
    if (this.refuse || request.headers.authorization !== `Bearer ${key}`) return void response.writeHead(401).end("{}");
    const path = (request.url ?? "").slice(base.length);
    if (request.method === "PUT" && path === "") {
      const report = await bodyOf<MachineReport>(request);
      this.reports.push(report);
      this.requests = this.requests.filter(({ id }) => id > report.handledRequestId);
      return void response.end(JSON.stringify({ requests: this.requests }));
    }
    // Como o servidor de verdade: um computador que ainda nao relatou nao existe para ele.
    if (!this.last) return void response.writeHead(404).end(JSON.stringify({ error: "Computador não encontrado." }));
    if (path === "/orders") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (this.orders.some(({ id }) => !this.accepted.includes(id))) this.deliver(response);
      else this.waiting.push(response);
      return;
    }
    const order = /^\/orders\/(\d+)\/accept$/.exec(path)?.[1];
    if (order) {
      this.accepted.push(Number(order));
      return void response.end(JSON.stringify({ accepted: true }));
    }
    const session = /^\/sessions\/([\w-]+)$/.exec(path)?.[1];
    if (session) {
      this.turns.push({ sessionId: session, report: await bodyOf<LocalChatReport>(request) });
      return void response.end("{}");
    }
    response.writeHead(404).end("{}");
  }
}

/** Um servidor de arquivos que aceita `Range`; `gate` segura o fim de cada resposta ate o teste soltar. */
export async function fileServer(data: Buffer, options: { firstBytes?: number } = {}): Promise<{ url: string; ranges: (string | undefined)[]; release: () => void; close: () => Promise<void> }> {
  const ranges: (string | undefined)[] = [];
  const held: (() => void)[] = [];
  let released = options.firstBytes === undefined;
  const server = await listen((request, response) => {
    ranges.push(request.headers.range);
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0);
    response.writeHead(from > 0 ? 206 : 200, from > 0 ? { "content-range": `bytes ${from}-${data.length - 1}/${data.length}` } : {});
    if (released) return void response.end(data.subarray(from));
    const middle = Math.max(from, options.firstBytes ?? 0);
    response.write(data.subarray(from, middle));
    held.push(() => response.end(data.subarray(middle)));
  });
  const release = () => {
    released = true;
    for (const finish of held.splice(0)) finish();
  };
  return { ...server, ranges, release };
}

/**
 * Um `llama-server` de mentira: o mesmo HTTP, num processo de verdade. Responde com o que perguntaram e com quantas mensagens recebeu;
 * "devagar" segura a resposta no meio, "cai" derruba o processo como quem ficou sem memoria.
 */
export async function fakeEngine(folder: string): Promise<{ program: () => Promise<string> }> {
  const path = join(folder, "llama-server");
  await writeFile(path, `#!${process.execPath}
const http = require("node:http");
const args = process.argv.slice(2);
if (args.includes("--list-devices")) { console.log("Available devices:"); process.exit(0); }
if (process.env.SEGREDO) { console.error("vazou"); process.exit(1); }
const port = Number(args[args.indexOf("--port") + 1]);
const context = Number(args[args.indexOf("-c") + 1]);
http.createServer(async (request, response) => {
  if (request.headers.authorization !== "Bearer " + process.env.LLAMA_API_KEY) return response.writeHead(401).end("{}");
  if (request.url === "/health") return response.end("{}");
  if (request.url === "/props") return response.end(JSON.stringify({ default_generation_settings: { n_ctx: context } }));
  let body = ""; for await (const chunk of request) body += chunk;
  const { messages } = JSON.parse(body);
  const question = messages.at(-1).content;
  if (question === "cai") { console.error("ggml: failed to allocate buffer"); process.exit(1); }
  const say = (content) => response.write("data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\\n\\n");
  say("Ouvi: ");
  if (question === "devagar") return;
  say(question + " (" + messages.length + ")");
  response.write("data: " + JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } }) + "\\n\\n");
  response.end("data: [DONE]\\n\\n");
}).listen(port, "127.0.0.1");
`);
  await chmod(path, 0o755);
  return { program: async () => path };
}

/** Um modelo do Ollama cujo arquivo e `data`. */
export function modelOf(data: Buffer, id = "ollama~pequeno~1b"): MachineModelSpec {
  return { id, name: "pequeno 1b", company: "Ollama", companyId: "ollama", bytes: data.length, sha256: sha256(data), source: { kind: "ollama", name: "pequeno", tag: "1b" } };
}
