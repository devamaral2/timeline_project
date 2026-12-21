import { z } from "zod";

const schema = z.object({
  /** Em desenvolvimento a porta fica entre 3900 e 3999 (`scripts/dev.mjs`); em producao a imagem fixa a 3003. */
  MCP_PORT: z.coerce.number().int().positive().default(3900),
  // 127.0.0.1 por padrao; no cluster o Deployment define 0.0.0.0 e a NetworkPolicy limita quem chega.
  MCP_HOST: z.string().min(1).default("127.0.0.1"),
  /** Bearer que o cliente do MCP (o Claude Code) apresenta. Gerado por ambiente; nunca o mesmo da chave do gateway. */
  MCP_TOKEN: z.string().min(32),
  /** Endereco da API (apps/api), sem barra final. So o `MCP_TOKEN` e o token por execucao falam direto com ela. */
  API_SERVICE_URL: z.string().url(),
  /**
   * Endereco do auth (apps/auth): por ele o MCP chama a API com a chave de acesso (ADR 0060) ou o token por execucao (ADR 0061)
   * que recebeu, e dele vem a chave publica que confere o token.
   */
  AUTH_SERVICE_URL: z.string().url().default("http://127.0.0.1:3002"),
  /** Chave que a API exige do gateway (`x-auth-gateway-key`). */
  AUTH_INTERNAL_SERVICE_KEY: z.string().min(32),
  /** O dono: as ferramentas chamadas com o `MCP_TOKEN` agem sobre os dados deste usuario, e so dele. */
  MCP_OWNER_USER_ID: z.string().min(1),
  /**
   * O segredo com que o worker assina o token de cada execucao do agente geral (ADR 0053), o caminho anterior ao emissor do auth
   * (ADR 0061), que continua enquanto a producao nao tem o emissor. Gerado por ambiente; igual no worker e aqui; nunca o mesmo
   * do `MCP_TOKEN`.
   */
  AGENT_RUN_TOKEN_SECRET: z.string().min(32).optional(),
});

export type McpConfig = z.infer<typeof schema>;

export function readConfig(source: NodeJS.ProcessEnv = process.env): McpConfig {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Invalid MCP configuration: ${fields}`);
  }
  const trimmed = (url: string) => url.replace(/\/+$/, "");
  return { ...parsed.data, API_SERVICE_URL: trimmed(parsed.data.API_SERVICE_URL), AUTH_SERVICE_URL: trimmed(parsed.data.AUTH_SERVICE_URL) };
}
