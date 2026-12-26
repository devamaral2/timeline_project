import { createAuthPublicKeys, jwksFetcher } from "@repo/runtime/auth-run-token";
import { readConfig } from "./config";
import { inClusterTransport, KubernetesClient } from "./kubernetes";
import { KubernetesComputerHost } from "./kubernetes-computer-host";
import { createBoxControllerServer } from "./server";
import { reportStartFailure } from "./termination";

/**
 * O controlador dos boxes (ADR 0057 e 0064): cria, liga, desliga e apaga o computador de cada pessoa, como o auth pede. So ele fala
 * com o Kubernetes, e so no namespace dos boxes; o auth, a API e o worker nao tem credencial do cluster.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  if (!config.kubernetes) throw new Error("KUBERNETES_SERVICE_HOST is not set: the box controller runs inside the cluster");
  if (!config.authJwksUrl) throw new Error("BOX_CONTROLLER_AUTH_JWKS_URL is not set: the controller verifies the signed requests from the auth");
  if (!config.box.authJwksUrl) throw new Error("AGENT_BOX_AUTH_JWKS_URL is not set: the boxes verify the run token with the auth's public keys");
  const computers = new KubernetesComputerHost({
    kube: new KubernetesClient(inClusterTransport(config.kubernetes)),
    spec: config.box,
  });
  const service = createBoxControllerServer({
    host: config.host,
    port: config.port,
    authKeys: createAuthPublicKeys({ fetchJwks: jwksFetcher(config.authJwksUrl) }),
    computers,
    revision: config.revision,
    log: (message) => console.log(message),
  });
  const port = await service.listen();
  console.log(`[box-controller] pronto em ${config.host}:${port} (namespace ${config.box.namespace})`);
  const shutdown = async () => {
    await service.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

bootstrap().catch((error: unknown) => {
  reportStartFailure(error);
  console.error(`[box-controller] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
