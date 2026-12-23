import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { BoxLayout } from "./box/box";

const schema = z.object({
  /** Em desenvolvimento a porta fica entre 3800 e 3899 (`scripts/dev.mjs`); na imagem do box fica numa porta fixa. */
  AGENT_BOX_PORT: z.coerce.number().int().positive().default(3800),
  // 127.0.0.1 por padrao; no container o compose define 0.0.0.0 e so a porta do box e exposta ao worker.
  AGENT_BOX_HOST: z.string().min(1).default("127.0.0.1"),
  /**
   * O dono do box (ADR 0057): o id do usuario a quem este box pertence. O box so atende token desse usuario; o de qualquer outro volta
   * 403, mesmo assinado com o segredo certo.
   */
  AGENT_BOX_OWNER_USER_ID: z.string().trim().min(1),
  /**
   * O JWKS do auth (`/.well-known/jwks.json`), de onde saem as chaves publicas que conferem o token por execucao (ADR 0061) e a
   * credencial da tela (ADR 0065): sem ele ninguem ve a tela pelo app. Na
   * nuvem, o endereco publico do auth, posto pelo box-controller; no modo local, o auth do `pnpm dev`. Nao e segredo.
   */
  AGENT_BOX_AUTH_JWKS_URL: z.url({ protocol: /^https?$/ }).optional(),
  /**
   * `container` (padrao): o box de um usuario na nuvem, uma pasta por projeto em `WORKSPACE_ROOT`, e so dentro de um container.
   * `local`: o box no computador do dono, com acesso completo, como um harness comum: o diretorio de trabalho e `AGENT_BOX_LOCAL_ROOT`
   * e os caminhos absolutos valem em qualquer lugar da maquina.
   */
  AGENT_BOX_MODE: z.enum(["container", "local"]).default("container"),
  /** No modo `local`, o diretorio de trabalho do coder. Padrao: a pasta pessoal do dono. */
  AGENT_BOX_LOCAL_ROOT: z.string().min(1).optional(),
  /**
   * Onde o box guarda o diario, as posses e as saidas longas. Padrao: `WORKSPACE_ROOT/.box` no modo `container`; no modo `local`,
   * `$XDG_STATE_HOME/braid-agent-box` (ou `~/.local/state/braid-agent-box`), fora dos arquivos do dono.
   */
  AGENT_BOX_STATE_DIR: z.string().min(1).optional(),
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
  /**
   * `1` liga a tela do computador (ADR 0065): Xvfb, openbox e um Chromium visivel, sempre aberto, que as tools `browser_*` dirigem. A
   * imagem o define. So vale no modo `container`: no modo `local` o navegador e o de sempre, sem janela, um por execucao.
   */
  AGENT_BOX_SCREEN: z.string().optional(),
  /**
   * Quanto o controle da tela espera a pagina fechada sem devolver voltar antes de ir para o agente (ADR 0065). Padrao: 60 s, que
   * dao para uma reconexao.
   */
  AGENT_BOX_CONTROL_GRACE_MS: z.coerce.number().int().nonnegative().default(60_000),
  /**
   * `http://<endereco>:<porta>` do proxy de saida dos boxes (ADR 0084), que o box-controller poe no pod: sem rede direta nem DNS, o
   * terminal, o git, os gerenciadores de pacote, o navegador e o proprio box saem por ele. Sem valor (dev, compose), o box sai como a
   * maquina sai; no modo `local` ele e ignorado.
   */
  AGENT_BOX_EGRESS_PROXY: z.url({ protocol: /^http$/ }).optional(),
  /** O Chromium do navegador do coder (as tools `browser_*`). A imagem do box o traz em /usr/bin/chromium; fora dela, sem valor, o Playwright procura o dele. */
  AGENT_BOX_CHROMIUM_PATH: z.string().min(1).optional(),
});

export interface AgentBoxConfig {
  port: number;
  host: string;
  /** O usuario dono do box (`AGENT_BOX_OWNER_USER_ID`). */
  ownerUserId: string;
  /** `AGENT_BOX_AUTH_JWKS_URL`. */
  authJwksUrl: string | undefined;
  mode: "container" | "local";
  layout: BoxLayout;
  /** A pasta do estado do box (diario, posses, saidas longas). */
  stateRoot: string;
  workspaceRoot: string;
  idleMs: number;
  maxRuns: number;
  journalTtlMs: number;
  chromiumPath: string | undefined;
  /**
   * O sandbox do proprio Chromium, nos dois jeitos de abrir o navegador. Desligado so no box dentro de um conteiner: sem root, sem
   * capabilities e com o seccomp padrao o Chromium nao cria o espaco de usuarios dele ("No usable sandbox!", provado por
   * `scripts/smoke-image.mjs`), e o pod nao e afrouxado por isso.
   */
  browserSandbox: boolean;
  /** O box sobe com a tela do computador (ADR 0065). */
  screen: boolean;
  /** `AGENT_BOX_CONTROL_GRACE_MS`. */
  controlGraceMs: number;
  /** `AGENT_BOX_EGRESS_PROXY`, so no modo `container`. */
  egressProxy: string | undefined;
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
  // O box confere so o que o auth assina: sem o JWKS nao teria como aceitar ninguem.
  if (!env.AGENT_BOX_AUTH_JWKS_URL) throw new Error("Invalid agent box configuration: AGENT_BOX_AUTH_JWKS_URL");
  const local = env.AGENT_BOX_MODE === "local";
  // Arquivos e shell sem a caixa seriam os do host do dono: so com um container de verdade, com o aval explicito do dev, ou no modo
  // `local`, que e justamente o box no computador do dono (o aval e escolher o modo).
  const allowHost = local || env.AGENT_BOX_ALLOW_HOST === "1";
  const containerExists = options.containerExists ?? (() => insideContainer(options.probe));
  const tools: AgentBoxConfig["tools"] =
    allowHost || containerExists()
      ? { enabled: true }
      : {
          enabled: false,
          reason: `this process is not inside a container (none of ${CONTAINER_MARKERS.join(", ")}, a kubepods/containerd/docker cgroup at ${INIT_CGROUP} or KUBERNETES_SERVICE_HOST), AGENT_BOX_ALLOW_HOST is not 1 and AGENT_BOX_MODE is not local: the box serves only /health, with no files or shell`,
        };
  const home = source.HOME || homedir();
  const layout: BoxLayout = local ? { kind: "local", folder: resolve(env.AGENT_BOX_LOCAL_ROOT ?? home) } : { kind: "projects" };
  const stateRoot = env.AGENT_BOX_STATE_DIR
    ? resolve(env.AGENT_BOX_STATE_DIR)
    : local
      ? join(source.XDG_STATE_HOME || join(home, ".local", "state"), "braid-agent-box")
      : join(env.WORKSPACE_ROOT, ".box");
  return {
    port: env.AGENT_BOX_PORT,
    host: env.AGENT_BOX_HOST,
    ownerUserId: env.AGENT_BOX_OWNER_USER_ID,
    authJwksUrl: env.AGENT_BOX_AUTH_JWKS_URL,
    mode: env.AGENT_BOX_MODE,
    layout,
    stateRoot,
    workspaceRoot: env.WORKSPACE_ROOT,
    idleMs: env.AGENT_BOX_IDLE_MS,
    maxRuns: env.AGENT_BOX_MAX_RUNS,
    journalTtlMs: env.AGENT_BOX_JOURNAL_TTL_MS,
    chromiumPath: env.AGENT_BOX_CHROMIUM_PATH,
    browserSandbox: local || !containerExists(),
    screen: env.AGENT_BOX_SCREEN === "1" && !local && tools.enabled,
    controlGraceMs: env.AGENT_BOX_CONTROL_GRACE_MS,
    egressProxy: local ? undefined : env.AGENT_BOX_EGRESS_PROXY,
    tools,
  };
}
