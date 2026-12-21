import { createHash } from "node:crypto";
import { z } from "zod";

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const QUANTITY = /^[1-9]\d*(Mi|Gi)$/;

const HTTP_URL = z.url({ protocol: /^https?$/ });

const schema = z.object({
  BOX_CONTROLLER_PORT: z.coerce.number().int().positive().default(3810),
  BOX_CONTROLLER_HOST: z.string().min(1).default("127.0.0.1"),
  /**
   * A credencial anterior do auth (`Authorization: Bearer`), aceita ate ela sair: o auth tambem assina cada pedido (ADR 0061).
   */
  BOX_CONTROLLER_TOKEN: z.string().min(32),
  /** O JWKS do auth por dentro do cluster, com o qual o controlador confere o pedido assinado. Sem ele so o token anterior vale. */
  BOX_CONTROLLER_AUTH_JWKS_URL: HTTP_URL.optional(),
  /**
   * O JWKS do auth pelo endereco **publico** dele, que cada computador le para conferir o token por execucao: um box so alcanca a
   * internet publica (ADR 0057). Sem ele o box so aceita a credencial anterior.
   */
  AGENT_BOX_AUTH_JWKS_URL: HTTP_URL.optional(),
  /** O segredo mestre dos boxes: daqui sai o segredo de cada box, gravado so no Secret daquele usuario. */
  AGENT_BOX_MASTER_SECRET: z.string().min(32),
  /** O namespace dos boxes (o mesmo `AGENT_BOX_NAMESPACE` do worker). */
  AGENT_BOX_NAMESPACE: z.string().regex(DNS_LABEL).default("braid-boxes"),
  /** A imagem do box (`apps/agent-box/Dockerfile`), ex.: `braid-agent-box:<sha>`. */
  AGENT_BOX_IMAGE: z.string().min(1),
  /** `Never` no k3s com a imagem importada (`k3s ctr images import`), como as outras. */
  AGENT_BOX_IMAGE_PULL_POLICY: z.enum(["Always", "IfNotPresent", "Never"]).default("Never"),
  /** O tamanho do volume de cada usuario (vale para os volumes novos; o k3s nao impoe o limite, ADR 0064). */
  AGENT_BOX_STORAGE: z.string().regex(QUANTITY).default("5Gi"),
  AGENT_BOX_STORAGE_CLASS: z.string().regex(DNS_LABEL).optional(),
  /** O limite de memoria e de processador de cada computador ligado; o pod pede 512Mi e 100m, entao o limite nao pode ser menor. */
  AGENT_BOX_MEMORY_LIMIT: z
    .string()
    .regex(QUANTITY)
    .refine((value) => Number.parseInt(value, 10) * (value.endsWith("Gi") ? 1024 : 1) >= 512)
    .default("2Gi"),
  AGENT_BOX_CPU_LIMIT: z
    .string()
    .regex(/^([1-9]\d*|[1-9]\d{2,}m)$/)
    .default("1"),
  /** Quanto o box espera a pagina que assumiu a tela voltar antes de devolver o controle ao agente (#438). Sem ele, o do box: 60 s. */
  AGENT_BOX_CONTROL_GRACE_MS: z.coerce.number().int().positive().optional(),
  /** O Kubernetes do proprio cluster: o kubelet injeta os dois. */
  KUBERNETES_SERVICE_HOST: z.string().min(1).optional(),
  KUBERNETES_SERVICE_PORT: z.coerce.number().int().positive().default(443),
});

export interface BoxControllerConfig {
  port: number;
  host: string;
  token: string;
  masterSecret: string;
  box: BoxSpec;
  /** `BOX_CONTROLLER_AUTH_JWKS_URL`. */
  authJwksUrl?: string;
  /** Muda quando a imagem ou um limite muda: o auth, ao ver outra, reaplica todos os computadores (ADR 0064). */
  revision: string;
  kubernetes?: { host: string; port: number };
}

/** O que todo box tem de igual: a imagem, o namespace e os limites. O que muda de um usuario para outro sai do id dele. */
export interface BoxSpec {
  namespace: string;
  image: string;
  imagePullPolicy: "Always" | "IfNotPresent" | "Never";
  storage: string;
  storageClass?: string;
  memoryLimit: string;
  cpuLimit: string;
  /** `AGENT_BOX_CONTROL_GRACE_MS`, quando configurado. */
  controlGraceMs?: number;
  /** De onde o box le as chaves publicas do auth (`AGENT_BOX_AUTH_JWKS_URL`). */
  authJwksUrl?: string;
}

/** A configuracao que impede a subida: so o nome das variaveis, porque o valor pode ser um segredo. */
export class ConfigError extends Error {
  constructor(readonly variables: string[]) {
    super(`Invalid box controller configuration: ${variables.join(", ")}`);
  }
}

export function readConfig(source: Readonly<Record<string, string | undefined>> = process.env): BoxControllerConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((issue) => issue.path.join(".")));
  const env = parsed.data;
  const box: BoxSpec = {
    namespace: env.AGENT_BOX_NAMESPACE,
    image: env.AGENT_BOX_IMAGE,
    imagePullPolicy: env.AGENT_BOX_IMAGE_PULL_POLICY,
    storage: env.AGENT_BOX_STORAGE,
    ...(env.AGENT_BOX_STORAGE_CLASS ? { storageClass: env.AGENT_BOX_STORAGE_CLASS } : {}),
    memoryLimit: env.AGENT_BOX_MEMORY_LIMIT,
    cpuLimit: env.AGENT_BOX_CPU_LIMIT,
    ...(env.AGENT_BOX_CONTROL_GRACE_MS ? { controlGraceMs: env.AGENT_BOX_CONTROL_GRACE_MS } : {}),
    ...(env.AGENT_BOX_AUTH_JWKS_URL ? { authJwksUrl: env.AGENT_BOX_AUTH_JWKS_URL } : {}),
  };
  return {
    port: env.BOX_CONTROLLER_PORT,
    host: env.BOX_CONTROLLER_HOST,
    token: env.BOX_CONTROLLER_TOKEN,
    masterSecret: env.AGENT_BOX_MASTER_SECRET,
    box,
    ...(env.BOX_CONTROLLER_AUTH_JWKS_URL ? { authJwksUrl: env.BOX_CONTROLLER_AUTH_JWKS_URL } : {}),
    revision: createHash("sha256").update(JSON.stringify(box)).digest("hex").slice(0, 16),
    ...(env.KUBERNETES_SERVICE_HOST ? { kubernetes: { host: env.KUBERNETES_SERVICE_HOST, port: env.KUBERNETES_SERVICE_PORT } } : {}),
  };
}
