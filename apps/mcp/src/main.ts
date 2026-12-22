import { assertLocalBind } from "@repo/runtime/local-bind";
import { readConfig } from "./config";
import { createMcpHttpServer } from "./server";

const config = readConfig();
// O MCP so e alcancado pelo auth (#470): fora do cluster, so a maquina.
assertLocalBind("MCP_HOST", config.MCP_HOST);
const server = createMcpHttpServer(config);

server.listen(config.MCP_PORT, config.MCP_HOST, () => {
  console.log(`MCP ouvindo em http://${config.MCP_HOST}:${config.MCP_PORT}/mcp`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
