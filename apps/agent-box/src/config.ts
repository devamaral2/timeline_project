import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const schema = z.object({
  /** Em desenvolvimento a porta fica entre 3800 e 3899 (`scripts/dev.mjs`); na imagem do box fica numa porta fixa. */
  AGENT_BOX_PORT: z.coerce.number().int().positive().default(3800),
  // 127.0.0.1 por padrao; no container o compose define 0.0.0.0 e so a porta do box e exposta ao worker.
  AGENT_BOX_HOST: z.string().min(1).default("127.0.0.1"),
  /** O segredo com que o worker assina o token por execucao (o mesmo `AGENT_RUN_TOKEN_SECRET` do worker e do `apps/mcp`). */
  AGENT_RUN_TOKEN_SECRET: z.string().min(32),
  /** A raiz dos workspaces: uma pasta por projeto, e o estado do box (diario, posses) em `.box/`. */
  WORKSPACE_ROOT: z.string().min(1).default("/workspace"),
  /**
   * `1` oferece as ferramentas de arquivo e shell fora de um container (desenvolvimento e testes). Sem ele, o box so as oferece
   * dentro de um container de verdade (`/.dockerenv`, `/run/.containerenv`, o cgroup do processo 1 ou `KUBERNETES_SERVICE_HOST`);
   * num host o que o coder fizesse seria feito na maquina do dono.
   */
  AGENT_BOX_ALLOW_HOST: z.string().optional(),
  /** Depois de tanto tempo sem chamada a posse do workspace de uma execucao vence. Padrao: 30 minutos. */
  AGENT_BOX_IDLE_MS: z.coerce.number().int().positive().default(30 * 60 * 1000),
  /** O teto global de execucoes com posse viva; acima dele a chamada volta com um erro de ferramenta claro. */
  AGENT_BOX_MAX_RUNS: z.coerce.number().int().positive().default(4),
  /** O diario e as saidas longas de uma execucao parada ha tanto tempo saem do volume na subida do box. Padrao: 7 dias. */
  AGENT_BOX_JOURNAL_TTL_MS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60 * 1000),
  /** O Chromium do navegador do coder (as tools `browser_*`). A imagem do box o traz em /usr/bin/chromium; fora dela, sem valor, o Playwright procura o dele. */
  AGENT_BOX_CHROMIUM_PATH: z.string().min(1).optional(),
});

export interface AgentBoxConfig {
  port: number;
  host: string;
  runTokenSecret: string;
  workspaceRoot: string;
  idleMs: number;
  maxRuns: number;
  journalTtlMs: number;
  chromiumPath: string | undefined;
  /** Com as ferramentas, o box atende o MCP; sem elas, so `/health`. */
  tools: { enabled: true } | { enabled: false; reason: string };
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
}

export function readConfig(source: NodeJS.ProcessEnv = process.env, options: ReadConfigOptions = {}): AgentBoxConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid agent box configuration: ${fields}`);
  }
  const env = parsed.data;
  // Arquivos e shell sem a caixa seriam os do host do dono: so com um container de verdade, ou com o aval explicito do dev.
  const allowHost = env.AGENT_BOX_ALLOW_HOST === "1";
  const containerExists = options.containerExists ?? (() => insideContainer(options.probe));
  const tools: AgentBoxConfig["tools"] =
    allowHost || containerExists()
      ? { enabled: true }
      : {
          enabled: false,
          reason: `this process is not inside a container (none of ${CONTAINER_MARKERS.join(", ")}, a kubepods/containerd/docker cgroup at ${INIT_CGROUP} or KUBERNETES_SERVICE_HOST) and AGENT_BOX_ALLOW_HOST is not 1: the box serves only /health, with no files or shell`,
        };
  return {
    port: env.AGENT_BOX_PORT,
    host: env.AGENT_BOX_HOST,
    runTokenSecret: env.AGENT_RUN_TOKEN_SECRET,
    workspaceRoot: env.WORKSPACE_ROOT,
    idleMs: env.AGENT_BOX_IDLE_MS,
    maxRuns: env.AGENT_BOX_MAX_RUNS,
    journalTtlMs: env.AGENT_BOX_JOURNAL_TTL_MS,
    chromiumPath: env.AGENT_BOX_CHROMIUM_PATH,
    tools,
  };
}
