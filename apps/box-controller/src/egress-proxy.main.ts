/** `node apps/box-controller/dist/egress-proxy.main.js`: o pod do proxy de saida dos boxes (ops/production/box-controller.yaml). */
import { readEgressConfig, startEgressProxy } from "./egress-proxy";

async function main(): Promise<void> {
  const config = readEgressConfig();
  const proxy = await startEgressProxy(config);
  console.log(`[egress-proxy] pronto em ${config.host}:${proxy.port}; saida: ${config.allow.join(" ")}`);
  const shutdown = async () => {
    await proxy.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error: unknown) => {
  console.error(`[egress-proxy] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
