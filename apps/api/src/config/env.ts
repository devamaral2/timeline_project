import { appDatabasePath } from "@repo/domain/persistence";
import { z } from "zod";

const serverSchema = z.object({
  API_PORT: z.coerce.number().int().positive().default(3001),
  // Interface em que o Nest escuta. O padrao — e o unico valor de producao — e
  // o loopback: quem fala com o backend e o Next, na mesma maquina. Em
  // desenvolvimento, `0.0.0.0` deixa o app mobile rodando no celular alcancar a
  // API pela rede local.
  API_HOST: z.string().min(1).default("127.0.0.1"),
  AUTH_INTERNAL_SERVICE_KEY: z.string().min(32).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  // Dono da configuracao editavel do agente (ADR 0004). Sem valor, ninguem altera a configuracao.
  AGENT_CONFIG_OWNER_USER_ID: z.string().min(1).optional(),
  // Pasta de skills e agentes que o agente le e edita (ADR 0005). Sem valor, vale o padrao de fabrica.
  AGENT_FILES_DIR: z.string().min(1).optional(),
  // Modo modelo do chat (ADR 0019): `POST /api/requests/model`. Cada chave liga um provedor no seletor (o OpenRouter
  // usa a `OPENROUTER_API_KEY` de cima); sem nenhuma, as rotas do modo respondem 404.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  // O MCP da agenda (apps/mcp), pelo qual o modelo le, cria e edita as entidades do dono. Sem o token, o modelo so
  // conversa. Sem a URL, vale a porta local do MCP (`MCP_PORT`).
  MCP_URL: z.string().url().optional(),
  MCP_TOKEN: z.string().min(32).optional(),
  // O dono que o MCP representa: so ele usa o modo modelo enquanto as ferramentas da agenda estao ligadas.
  MCP_OWNER_USER_ID: z.string().min(1).optional(),
  // Claude Code com a assinatura (ADR 0037): o provedor `claude_code` do modo modelo roda o `claude` desta maquina,
  // com o login dela. Ligado fora de producao; `off` desliga, `on` liga em qualquer ambiente. Sem diferenciar
  // maiusculas; um valor que nao e nenhum dos dois desliga, em vez de impedir a API de subir.
  BRAID_CLAUDE_CODE: z
    .preprocess((value) => (typeof value === "string" ? value.trim().toLowerCase() : value), z.enum(["off", "on"]).catch("off"))
    .optional(),
  // O executavel (sem valor, o `claude` do PATH) e a pasta em que cada conversa trabalha (sem valor,
  // `~/Documents/projects` quando existe, senao a pasta pessoal).
  BRAID_CLAUDE_EXECUTABLE: z.string().min(1).default("claude"),
  BRAID_CLAUDE_CWD: z.string().min(1).optional(),
  // Conexoes do Composio (`/api/ai/connections`): a chave do projeto Composio. Sem ela, a pagina de conexoes diz que o
  // Composio nao esta configurado e as rotas que buscam ou mudam respondem 404.
  COMPOSIO_API_KEY: z.string().min(1).optional(),
  // A tela do computador de cada pessoa (ADR 0065). A raiz da tela so abre telas; quem a calcula e o carregador do 1Password, a
  // partir do segredo mestre dos boxes, que a API nunca recebe. O box fica no namespace dos boxes, ou, no computador do dono
  // (`pnpm dev`), em AGENT_LOCAL_BOX_URL. Sem raiz ou sem endereco, a pagina diz que nao ha computador.
  AGENT_SCREEN_ROOT_SECRET: z.string().min(32).optional(),
  AGENT_BOX_NAMESPACE: z.string().min(1).optional(),
  AGENT_LOCAL_BOX_URL: z.string().url().optional(),
  // A chave publica do vault (ADR 0066, `vN:<chave>`): nao e segredo e a API so cifra com ela. Sem ela, o vault nao esta pronto.
  VAULT_PUBLIC_KEY: z.string().min(1).optional(),
  // O uso gratis (spec #436): o modelo e o total de pedidos por pessoa. Sem um dos dois, ou com o limite invalido, nao ha uso
  // gratis e a subida avisa (`freeUsageSettings`); um valor errado nao impede a API de subir. A chave do modelo e so do worker.
  FREE_MODEL: z.string().optional(),
  FREE_REQUEST_LIMIT: z.string().optional(),
  NODE_ENV: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

/**
 * Em arquivos .env uma chave sem valor (`API_PORT=`) chega como string vazia, e
 * nao como ausente. Tratar as duas do mesmo jeito evita que `API_PORT=` vire a
 * porta 0.
 */
function orUndefined(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}

export function getServerEnv(source?: Record<string, string | undefined>): ServerEnv {
  const read = (key: keyof ServerEnv) => orUndefined(source?.[key] ?? process.env[key]);
  const mcpPort = orUndefined(source?.MCP_PORT ?? process.env.MCP_PORT);

  return serverSchema.parse({
    API_PORT: read("API_PORT"),
    API_HOST: read("API_HOST"),
    AUTH_INTERNAL_SERVICE_KEY: read("AUTH_INTERNAL_SERVICE_KEY"),
    OPENROUTER_API_KEY: read("OPENROUTER_API_KEY"),
    AGENT_CONFIG_OWNER_USER_ID: read("AGENT_CONFIG_OWNER_USER_ID"),
    AGENT_FILES_DIR: read("AGENT_FILES_DIR"),
    ANTHROPIC_API_KEY: read("ANTHROPIC_API_KEY"),
    OPENAI_API_KEY: read("OPENAI_API_KEY"),
    MCP_URL: read("MCP_URL") ?? localMcpUrl(mcpPort),
    MCP_TOKEN: read("MCP_TOKEN"),
    MCP_OWNER_USER_ID: read("MCP_OWNER_USER_ID"),
    BRAID_CLAUDE_CODE: read("BRAID_CLAUDE_CODE"),
    BRAID_CLAUDE_EXECUTABLE: read("BRAID_CLAUDE_EXECUTABLE"),
    BRAID_CLAUDE_CWD: read("BRAID_CLAUDE_CWD"),
    COMPOSIO_API_KEY: read("COMPOSIO_API_KEY"),
    AGENT_SCREEN_ROOT_SECRET: read("AGENT_SCREEN_ROOT_SECRET"),
    AGENT_BOX_NAMESPACE: read("AGENT_BOX_NAMESPACE"),
    AGENT_LOCAL_BOX_URL: read("AGENT_LOCAL_BOX_URL"),
    VAULT_PUBLIC_KEY: read("VAULT_PUBLIC_KEY"),
    FREE_MODEL: read("FREE_MODEL"),
    FREE_REQUEST_LIMIT: read("FREE_REQUEST_LIMIT"),
    NODE_ENV: read("NODE_ENV"),
  });
}

/** A porta do MCP de desenvolvimento quando a worktree nao tem a sua (`MCP_PORT`): a primeira da faixa 3900-3999. */
const DEFAULT_MCP_PORT = "3900";

/** Em desenvolvimento o MCP sobe no loopback, na porta da worktree. */
function localMcpUrl(port: string | undefined): string {
  return `http://127.0.0.1:${port ?? DEFAULT_MCP_PORT}/mcp`;
}

export interface DatabaseEnv {
  API_DATABASE_PATH: string;
}

/** O arquivo SQLite da API (ADR 0024, `app.db`): o default e a resolucao sao de `packages/domain`, que o worker tambem usa. */
export function getDatabaseEnv(source?: Record<string, string | undefined>): DatabaseEnv {
  return { API_DATABASE_PATH: appDatabasePath({ API_DATABASE_PATH: orUndefined(source?.API_DATABASE_PATH ?? process.env.API_DATABASE_PATH) }) };
}
