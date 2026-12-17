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
   * (capability `workspace`). Fora dele (`none`, o padrao) o coder roda como researcher.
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

export function readConfig(source: NodeJS.ProcessEnv = process.env): AgentServiceConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid agent service configuration: ${fields}`);
  }
  const { AGENT_SERVICE_PORT: port, AGENT_SERVICE_HOST: host, AGENT_SERVICE_TOKEN: token, BRAID_MCP_URL: appMcpUrl } = parsed.data;
  const { AGENT_SERVICE_SANDBOX: sandbox, WORKSPACE_ROOT: root, WORKSPACE_CWD: cwd } = parsed.data;
  return { port, host, token, ...(appMcpUrl ? { appMcpUrl } : {}), sandbox, workspace: { root, ...(cwd ? { cwd } : {}) } };
}
