/**
 * `node apps/box-controller/dist/check-computer.cli.js create|delete braid-check-<nome>`, de dentro do pod do controlador, com a
 * conta de servico dele. Quem chama e ops/production/check-computers.sh. Imprime so o nome do computador.
 */
import { runCheckComputer } from "./check-computer";
import { readConfig } from "./config";
import { inClusterTransport, KubernetesClient } from "./kubernetes";

async function main(): Promise<void> {
  const [operation = "", userId = ""] = process.argv.slice(2);
  const placeholder = "x".repeat(32);
  const { kubernetes } = readConfig({ ...process.env, AGENT_BOX_MASTER_SECRET: placeholder, BOX_CONTROLLER_TOKEN: placeholder });
  if (!kubernetes) throw new Error("KUBERNETES_SERVICE_HOST is not set: run it inside the box controller pod");
  const kube = new KubernetesClient(inClusterTransport(kubernetes));
  console.log(await runCheckComputer({ operation, userId, env: process.env, kube }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
