import { createHash } from "node:crypto";
import { deriveScreenRootSecret, deriveUserScreenSecret } from "@repo/runtime/screen-token";
import { deriveUserBoxSecret, USER_BOX_PORT, userBoxId } from "@repo/runtime/user-box";
import type { ComputerPower } from "./computer-host";
import type { BoxSpec } from "./config";

/** Um objeto do Kubernetes, como o server-side apply o recebe (JSON e YAML valido). */
export interface KubeObject {
  apiVersion: string;
  kind: string;
  metadata: { name: string; namespace: string; labels?: Record<string, string>; annotations?: Record<string, string> };
  [key: string]: unknown;
}

/** O rotulo que todo box carrega: a NetworkPolicy do namespace casa por ele. */
export const BOX_APP_LABEL = { app: "agent-box" } as const;
/** O rotulo do box de um usuario: o Service so aponta para o pod do mesmo usuario. */
export const BOX_ID_LABEL = "braid.dev/box";
/** A anotacao com o dono (o id cru do usuario nao serve de rotulo: pode ter caracteres que o rotulo nao aceita). */
export const BOX_OWNER_ANNOTATION = "braid.dev/owner-user-id";
export const MANAGED_BY = { "app.kubernetes.io/managed-by": "braid-box-controller" } as const;

export interface UserBoxManifestsInput {
  userId: string;
  masterSecret: string;
  spec: BoxSpec;
  /** Ligado (um pod) ou dormindo (nenhum pod; o volume e o Secret ficam). */
  power: ComputerPower;
}

/**
 * Os objetos do box de um usuario (ADR 0057), um conjunto por usuario e nada dividido com outro:
 *
 * - **Secret** `<box>`: o dono, o segredo DESTE box e o segredo da tela dele (ADR 0065), derivados do mestre pelo id. O mestre nunca
 *   entra no namespace dos boxes.
 * - **PVC** `<box>-workspace`: o volume do usuario. Nenhum outro pod o monta.
 * - **Deployment** `<box>`: um pod no ar, ou nenhum com o box dormindo, `Recreate` (o volume e RWO), sem a conta de servico do Kubernetes, sem as variaveis de servico
 *   do cluster, sem root, sem capabilities, so leitura fora do volume, do `/tmp` e do `/dev/shm`. A pasta pessoal fica no volume.
 * - **Service** `<box>`: aponta so para o pod com o rotulo deste box.
 *
 * A rede (so o pod da API chega aos boxes, e um box nao chega a outro nem ao cluster) e da NetworkPolicy do namespace
 * (`ops/production/box-controller.yaml`), que vale para todo box pelo rotulo `app: agent-box`.
 */
export function userBoxManifests(input: UserBoxManifestsInput): KubeObject[] {
  const { userId, spec } = input;
  const name = userBoxId(userId);
  const namespace = spec.namespace;
  const labels = { ...BOX_APP_LABEL, [BOX_ID_LABEL]: name, ...MANAGED_BY };
  const annotations = { [BOX_OWNER_ANNOTATION]: userId };
  const secret = deriveUserBoxSecret(input.masterSecret, userId);
  // O segredo da tela (ADR 0065): abre `/v1/screen` e mais nada.
  const screenSecret = deriveUserScreenSecret(deriveScreenRootSecret(input.masterSecret), userId);
  // O hash dos segredos no pod: se o mestre mudar, ou um segredo novo entrar, o pod sobe de novo com eles.
  const secretVersion = createHash("sha256").update(`${secret}:${screenSecret}`).digest("hex").slice(0, 16);

  const secretObject: KubeObject = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name, namespace, labels, annotations },
    type: "Opaque",
    stringData: { AGENT_BOX_OWNER_USER_ID: userId, AGENT_BOX_TOKEN_SECRET: secret, AGENT_BOX_SCREEN_SECRET: screenSecret },
  };

  const volume: KubeObject = {
    apiVersion: "v1",
    kind: "PersistentVolumeClaim",
    metadata: { name: `${name}-workspace`, namespace, labels, annotations },
    spec: {
      accessModes: ["ReadWriteOnce"],
      resources: { requests: { storage: spec.storage } },
      ...(spec.storageClass ? { storageClassName: spec.storageClass } : {}),
    },
  };

  const deployment: KubeObject = {
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: { name, namespace, labels, annotations },
    spec: {
      replicas: input.power === "on" ? 1 : 0,
      strategy: { type: "Recreate" },
      selector: { matchLabels: { [BOX_ID_LABEL]: name } },
      template: {
        metadata: { labels, annotations: { ...annotations, "braid.dev/secret-version": secretVersion } },
        spec: {
          // O box nao fala com o Kubernetes: sem token da conta de servico no pod.
          automountServiceAccountToken: false,
          // Sem as variaveis `<SERVICO>_SERVICE_HOST` do namespace: o box nao descobre os outros boxes por elas.
          enableServiceLinks: false,
          securityContext: { fsGroup: 1000, runAsNonRoot: true, seccompProfile: { type: "RuntimeDefault" } },
          volumes: [
            { name: "workspace", persistentVolumeClaim: { claimName: `${name}-workspace` } },
            { name: "shm", emptyDir: { medium: "Memory", sizeLimit: "1Gi" } },
            // Cache e temporarios (inclusive o do navegador e o dos gerenciadores de pacote): fora do volume da pessoa. A pasta pessoal
            // fica no volume (`HOME=/workspace/.home`, definido pela imagem).
            { name: "tmp", emptyDir: { sizeLimit: "4Gi" } },
          ],
          containers: [
            {
              name: "agent-box",
              image: spec.image,
              imagePullPolicy: spec.imagePullPolicy,
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 1000,
                runAsGroup: 1000,
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ["ALL"] },
                seccompProfile: { type: "RuntimeDefault" },
              },
              envFrom: [{ secretRef: { name } }],
              env: [
                { name: "AGENT_BOX_MODE", value: "container" },
                // O endereco publico do JWKS do auth, por onde o box confere o token por execucao (ADR 0061). Nao e segredo.
                ...(spec.authJwksUrl ? [{ name: "AGENT_BOX_AUTH_JWKS_URL", value: spec.authJwksUrl }] : []),
                ...(spec.controlGraceMs ? [{ name: "AGENT_BOX_CONTROL_GRACE_MS", value: String(spec.controlGraceMs) }] : []),
              ],
              volumeMounts: [
                { name: "workspace", mountPath: "/workspace" },
                { name: "shm", mountPath: "/dev/shm" },
                { name: "tmp", mountPath: "/tmp" },
              ],
              ports: [{ containerPort: USER_BOX_PORT }],
              // Quem acorda o computador espera o pod ficar pronto (ADR 0064): as sondas perguntam a cada segundo ou dois, para a
              // partida nao esperar pela sonda. O prazo de partida segue de 5 minutos.
              startupProbe: { httpGet: { path: "/health", port: USER_BOX_PORT }, periodSeconds: 1, failureThreshold: 300 },
              readinessProbe: { httpGet: { path: "/health", port: USER_BOX_PORT }, periodSeconds: 2 },
              livenessProbe: { httpGet: { path: "/health", port: USER_BOX_PORT }, periodSeconds: 20 },
              // A memoria pedida cobre a tela parada (ADR 0065: Xvfb, openbox, Chromium e o box).
              resources: { requests: { cpu: "100m", memory: "768Mi" }, limits: { cpu: spec.cpuLimit, memory: spec.memoryLimit } },
            },
          ],
        },
      },
    },
  };

  const service: KubeObject = {
    apiVersion: "v1",
    kind: "Service",
    metadata: { name, namespace, labels, annotations },
    spec: { type: "ClusterIP", selector: { [BOX_ID_LABEL]: name }, ports: [{ port: USER_BOX_PORT, targetPort: USER_BOX_PORT }] },
  };

  // O Secret e o volume antes do Deployment que os usa.
  return [secretObject, volume, deployment, service];
}
