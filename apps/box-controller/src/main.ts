import { readConfig } from "./config";
import { inClusterTransport, KubernetesApplier } from "./kubernetes";
import { UserBoxProvisioner } from "./provisioner";
import { createBoxControllerServer } from "./server";

/**
 * O controlador dos boxes (ADR 0057): cria o box de cada usuario que o auth pede. So ele fala com o Kubernetes, e so no namespace
 * dos boxes; o auth, a API e o worker nao tem credencial do cluster.
 */
async function bootstrap(): Promise<void> {
  const config = readConfig();
  if (!config.kubernetes) throw new Error("KUBERNETES_SERVICE_HOST is not set: the box controller runs inside the cluster");
  const provisioner = new UserBoxProvisioner({
    kube: new KubernetesApplier(inClusterTransport(config.kubernetes)),
    masterSecret: config.masterSecret,
    spec: config.box,
  });
  const service = createBoxControllerServer({
    host: config.host,
    port: config.port,
    token: config.token,
    ensure: (userId, state) => provisioner.ensure(userId, state),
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
  console.error(`[box-controller] nao subiu: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
