import { readFileSync } from "node:fs";
import { request } from "node:https";
import type { KubeObject } from "./manifests";

/** O que o controlador pede ao Kubernetes: aplicar um objeto (server-side apply), idempotente. */
export interface KubeApplier {
  apply(object: KubeObject): Promise<void>;
}

/** Uma requisicao HTTP ao servidor do Kubernetes: os testes trocam por uma de mentira. */
export type KubeTransport = (input: { method: string; path: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; body: string }>;

/** O caminho REST de cada tipo que o controlador cria. So estes: o papel (Role) do controlador nao permite outros. */
const RESOURCES: Record<string, { prefix: string; plural: string }> = {
  "v1/Secret": { prefix: "/api/v1", plural: "secrets" },
  "v1/PersistentVolumeClaim": { prefix: "/api/v1", plural: "persistentvolumeclaims" },
  "v1/Service": { prefix: "/api/v1", plural: "services" },
  "apps/v1/Deployment": { prefix: "/apis/apps/v1", plural: "deployments" },
};

export const FIELD_MANAGER = "braid-box-controller";

/** O caminho do server-side apply de um objeto, so no namespace dele. */
export function applyPath(object: KubeObject): string {
  const resource = RESOURCES[`${object.apiVersion}/${object.kind}`];
  if (!resource) throw new Error(`O controlador nao cria ${object.apiVersion}/${object.kind}.`);
  const { name, namespace } = object.metadata;
  return `${resource.prefix}/namespaces/${encodeURIComponent(namespace)}/${resource.plural}/${encodeURIComponent(name)}?fieldManager=${FIELD_MANAGER}&force=true`;
}

/**
 * O cliente do Kubernetes do proprio cluster: server-side apply (`PATCH` com `application/apply-patch+yaml`; JSON e YAML valido)
 * com o token da conta de servico do pod. Aplicar o mesmo objeto de novo nao muda nada, entao criar o box de um usuario duas vezes
 * e seguro. Nenhuma dependencia: so o `https` do Node com a CA do cluster.
 */
export class KubernetesApplier implements KubeApplier {
  constructor(private readonly transport: KubeTransport) {}

  async apply(object: KubeObject): Promise<void> {
    const response = await this.transport({
      method: "PATCH",
      path: applyPath(object),
      headers: { "content-type": "application/apply-patch+yaml", accept: "application/json" },
      body: JSON.stringify(object),
    });
    if (response.status < 200 || response.status >= 300) {
      // So o status e o motivo do Kubernetes (`reason`), nunca o corpo: o de um Secret traria o segredo de volta.
      let reason = "";
      try {
        reason = String((JSON.parse(response.body) as { reason?: unknown }).reason ?? "");
      } catch {
        // Corpo que nao e JSON: fica so o status.
      }
      throw new Error(`Kubernetes answered ${response.status}${reason ? ` (${reason})` : ""} to ${object.kind} ${object.metadata.name}`);
    }
  }
}

const SERVICE_ACCOUNT = "/var/run/secrets/kubernetes.io/serviceaccount";

/** O transporte de dentro do cluster: o endereco do kubelet, a CA e o token da conta de servico (lido a cada chamada: ele gira). */
export function inClusterTransport(target: { host: string; port: number }, folder = SERVICE_ACCOUNT): KubeTransport {
  const ca = readFileSync(`${folder}/ca.crt`);
  return ({ method, path, headers, body }) =>
    new Promise((resolve, reject) => {
      const token = readFileSync(`${folder}/token`, "utf8").trim();
      const req = request(
        {
          host: target.host,
          port: target.port,
          method,
          path,
          ca,
          headers: { ...headers, authorization: `Bearer ${token}`, "content-length": Buffer.byteLength(body) },
          timeout: 15_000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          res.on("error", reject);
        },
      );
      req.on("timeout", () => req.destroy(new Error("Kubernetes did not answer in 15 s")));
      req.on("error", reject);
      req.end(body);
    });
}
