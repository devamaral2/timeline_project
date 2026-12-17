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
});

export interface AgentServiceConfig {
  port: number;
  host: string;
  token: string;
  appMcpUrl?: string;
}

export function readConfig(source: NodeJS.ProcessEnv = process.env): AgentServiceConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid agent service configuration: ${fields}`);
  }
  const { AGENT_SERVICE_PORT: port, AGENT_SERVICE_HOST: host, AGENT_SERVICE_TOKEN: token, BRAID_MCP_URL: appMcpUrl } = parsed.data;
  return { port, host, token, ...(appMcpUrl ? { appMcpUrl } : {}) };
}
