// SO PARA TESTES: um servidor MCP falso por stdio (uma mensagem JSON-RPC por linha). Sobe um processo neto, como o `npx` sobe o
// servidor de verdade, para o teste provar que a arvore inteira morre.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });

// Para o teste achar os processos mesmo quando a montagem falha antes de uma tool poder contar os pids.
if (process.env.FAKE_PID_FILE) writeFileSync(process.env.FAKE_PID_FILE, JSON.stringify({ server: process.pid, grandchild: grandchild.pid }));

const tools = [
  { name: "echo", description: "Devolve o texto.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "big", description: "Devolve 30 mil caracteres.", inputSchema: { type: "object", properties: {} } },
  { name: "pids", description: "Os pids deste servidor e do neto.", inputSchema: { type: "object", properties: {} } },
  { name: "hang", description: "Nunca responde.", inputSchema: { type: "object", properties: {} } },
  { name: "env", description: "O valor de uma variavel do ambiente do processo.", inputSchema: { type: "object", properties: { name: { type: "string" } } } },
];

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const call = (name, args) => {
  switch (name) {
    case "echo":
      return { content: [{ type: "text", text: `eco: ${args.text}` }] };
    case "big":
      return { content: [{ type: "text", text: "x".repeat(30_000) }] };
    case "pids":
      return { content: [{ type: "text", text: JSON.stringify({ server: process.pid, grandchild: grandchild.pid }) }] };
    case "env":
      return { content: [{ type: "text", text: String(process.env[args.name] ?? "") }] };
    default:
      return { content: [{ type: "text", text: `sem a tool ${name}` }], isError: true };
  }
};

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  switch (message.method) {
    case "initialize":
      return send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake-stdio", version: "1.0.0" } } });
    case "tools/list":
      return send({ jsonrpc: "2.0", id: message.id, result: { tools } });
    case "tools/call":
      if (message.params.name === "hang") return;
      return send({ jsonrpc: "2.0", id: message.id, result: call(message.params.name, message.params.arguments ?? {}) });
    case "ping":
      return send({ jsonrpc: "2.0", id: message.id, result: {} });
    default:
      return send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  }
}).on("close", () => process.exit(0));
