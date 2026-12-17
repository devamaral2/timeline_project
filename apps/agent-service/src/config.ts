import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const schema = z.object({
  /** Em desenvolvimento a porta fica entre 3800 e 3899 (`scripts/dev.mjs`); na imagem do box fica numa porta fixa. */
  AGENT_SERVICE_PORT: z.coerce.number().int().positive().default(3800),
  // 127.0.0.1 por padrao; no container o compose define 0.0.0.0 e so a porta do servico e exposta ao worker.
  AGENT_SERVICE_HOST: z.string().min(1).default("127.0.0.1"),
  /** O Bearer que o worker apresenta no WebSocket. Gerado por ambiente; igual nos dois lados. */
  AGENT_SERVICE_TOKEN: z.string().min(32),
  /** O `apps/mcp`, de onde vem a capability `app` (ADR 0053): `http://host:porta/mcp`. Sem ele, o servico nao a oferece. */
  BRAID_MCP_URL: z.string().url().optional(),
  /**
   * `container` diz que o servico roda dentro do box (a imagem do `Dockerfile`), e so entao o papel `coder` tem arquivos e shell
   * (capability `workspace`). Fora dele (`none`, o padrao) o coder roda como researcher. So vale se o container existe de verdade
   * (`/.dockerenv`, `/run/.containerenv`, o cgroup do processo 1 ou `KUBERNETES_SERVICE_HOST`): num host o valor e ignorado, com um aviso (P11).
   */
  AGENT_SERVICE_SANDBOX: z.enum(["container", "none"]).default("none"),
  /** A raiz do workspace do coder: nada fora dela e lido nem gravado pelas tools de arquivo. */
  WORKSPACE_ROOT: z.string().min(1).default("/workspace"),
  /** O diretorio de trabalho do coder (relativo a raiz); de onde sobe a busca do AGENTS.md do repositorio. Padrao: a raiz. */
  WORKSPACE_CWD: z.string().min(1).optional(),
});

export interface AgentServiceConfig {
  port: number;
  host: string;
  token: string;
  appMcpUrl?: string;
  sandbox: "container" | "none";
  workspace: { root: string; cwd?: string };
}

/** Os arquivos que o Docker e o Podman criam dentro de todo container. */
const CONTAINER_MARKERS = ["/.dockerenv", "/run/.containerenv"] as const;
/** Onde o cgroup do processo 1 diz em que runtime ele roda; o kubelet e o containerd nao criam os marcadores acima. */
const INIT_CGROUP = "/proc/1/cgroup";
const CGROUP_WORDS = ["kubepods", "containerd", "docker"] as const;

/** O que a deteccao olha no sistema; nos testes, uma sonda de mentira. */
export interface ContainerProbe {
  fileExists(path: string): boolean;
  /** O texto do arquivo, ou `undefined` se nao da para le-lo (sem `/proc`, por exemplo). */
  readFile(path: string): string | undefined;
  env: Readonly<Record<string, string | undefined>>;
}

const systemProbe = (): ContainerProbe => ({
  fileExists: existsSync,
  readFile: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  },
  env: process.env,
});

/**
 * O processo roda num container? Sim se um marcador do Docker ou do Podman existe, se o cgroup do processo 1 cita `kubepods`,
 * `containerd` ou `docker`, ou se o Kubernetes injetou `KUBERNETES_SERVICE_HOST` (P11). Num host comum nada disso aparece.
 */
export function insideContainer(probe: ContainerProbe = systemProbe()): boolean {
  if (CONTAINER_MARKERS.some((marker) => probe.fileExists(marker))) return true;
  const cgroup = probe.readFile(INIT_CGROUP);
  if (cgroup !== undefined && CGROUP_WORDS.some((word) => cgroup.includes(word))) return true;
  return (probe.env.KUBERNETES_SERVICE_HOST ?? "") !== "";
}

export interface ReadConfigOptions {
  /** Diz se o processo roda num container de verdade; nos testes, uma funcao injetada. Padrao: `insideContainer(probe)`. */
  containerExists?: () => boolean;
  /** A sonda que `insideContainer` usa quando `containerExists` nao vem. Padrao: o sistema. */
  probe?: ContainerProbe;
  /** Onde o aviso de `container` num host sai. Padrao: `console.warn`. */
  warn?: (message: string) => void;
}

export function readConfig(source: NodeJS.ProcessEnv = process.env, options: ReadConfigOptions = {}): AgentServiceConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid agent service configuration: ${fields}`);
  }
  const { AGENT_SERVICE_PORT: port, AGENT_SERVICE_HOST: host, AGENT_SERVICE_TOKEN: token, BRAID_MCP_URL: appMcpUrl } = parsed.data;
  const { AGENT_SERVICE_SANDBOX: requested, WORKSPACE_ROOT: root, WORKSPACE_CWD: cwd } = parsed.data;
  // Arquivos e shell sem a caixa seriam os do host do dono: `container` so liga o workspace se o container existe.
  const containerExists = options.containerExists ?? (() => insideContainer(options.probe));
  const sandbox = requested === "container" && !containerExists() ? "none" : requested;
  if (sandbox !== requested) {
    (options.warn ?? console.warn)(
      `AGENT_SERVICE_SANDBOX=container ignored: this process is not inside a container (none of ${CONTAINER_MARKERS.join(", ")}, a kubepods/containerd/docker cgroup at ${INIT_CGROUP} or KUBERNETES_SERVICE_HOST). Running as host: the coder role has no files or shell.`,
    );
  }
  return { port, host, token, ...(appMcpUrl ? { appMcpUrl } : {}), sandbox, workspace: { root, ...(cwd ? { cwd } : {}) } };
}
