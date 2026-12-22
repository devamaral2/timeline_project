import { appDatabasePath } from "@repo/domain/persistence";
import { z } from "zod";

const serverSchema = z.object({
  API_PORT: z.coerce.number().int().positive().default(3001),
  // Interface em que a API escuta. Fora do cluster so vale o loopback (o padrao): quem a alcanca e o auth, na mesma maquina, e
  // o celular entra pelo auth. No cluster o container usa `0.0.0.0` e a NetworkPolicy deixa chegar so o pod do auth.
  API_HOST: z.string().min(1).default("127.0.0.1"),
  // Pasta de skills e agentes que o agente le e edita (ADR 0005). Sem valor, vale o padrao de fabrica.
  AGENT_FILES_DIR: z.string().min(1).optional(),
  // Nenhuma chave de provedor de modelo vem do ambiente (#487, ADR 0067): o modo modelo (`POST /api/requests/model`) liga os provedores
  // pelas chaves que a pessoa salvou no Vault.
  // O dono da maquina (ADR 0037, o `claude_code`): a maquina guarda a chave de acesso dele (segredo, so do `.env.local`, nunca do
  // 1Password nem de um manifesto) e o dono e o usuario que o auth devolve para ela, pela porta interna. Sem a chave, ou com ela
  // recusada, ninguem e dono e o `claude_code` fica desligado.
  BRAID_OWNER_ACCESS_KEY: z.string().min(1).optional(),
  AUTH_INTERNAL_URL: z.string().url().optional(),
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
  // A tela do computador de cada pessoa (ADR 0065). A API nao tem segredo para ela: repassa a credencial que o auth assina. O box
  // fica no namespace dos boxes, ou, no computador do dono (`pnpm dev`), em AGENT_LOCAL_BOX_URL. Sem endereco, a pagina diz que nao
  // ha computador.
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

  return serverSchema.parse({
    API_PORT: read("API_PORT"),
    API_HOST: read("API_HOST"),
    AGENT_FILES_DIR: read("AGENT_FILES_DIR"),
    BRAID_OWNER_ACCESS_KEY: read("BRAID_OWNER_ACCESS_KEY"),
    AUTH_INTERNAL_URL: read("AUTH_INTERNAL_URL"),
    BRAID_CLAUDE_CODE: read("BRAID_CLAUDE_CODE"),
    BRAID_CLAUDE_EXECUTABLE: read("BRAID_CLAUDE_EXECUTABLE"),
    BRAID_CLAUDE_CWD: read("BRAID_CLAUDE_CWD"),
    AGENT_BOX_NAMESPACE: read("AGENT_BOX_NAMESPACE"),
    AGENT_LOCAL_BOX_URL: read("AGENT_LOCAL_BOX_URL"),
    VAULT_PUBLIC_KEY: read("VAULT_PUBLIC_KEY"),
    FREE_MODEL: read("FREE_MODEL"),
    FREE_REQUEST_LIMIT: read("FREE_REQUEST_LIMIT"),
    NODE_ENV: read("NODE_ENV"),
  });
}

export interface DatabaseEnv {
  API_DATABASE_PATH: string;
}

/** O arquivo SQLite da API (ADR 0024, `app.db`): o default e a resolucao sao de `packages/domain`, que o worker tambem usa. */
export function getDatabaseEnv(source?: Record<string, string | undefined>): DatabaseEnv {
  return { API_DATABASE_PATH: appDatabasePath({ API_DATABASE_PATH: orUndefined(source?.API_DATABASE_PATH ?? process.env.API_DATABASE_PATH) }) };
}

/**
 * O auth, de onde a API le as chaves publicas (`/.well-known/jwks.json`) com que confere o cracha de cada pedido (ADR 0070). Sem
 * o endereco a API nao sobe: nao ha modo sem cracha. Ela pode subir antes do auth; ate ele responder, todo pedido e recusado.
 */
export function getAuthEnv(source?: Record<string, string | undefined>): { AUTH_SERVICE_URL: string } {
  const value = orUndefined(source?.AUTH_SERVICE_URL ?? process.env.AUTH_SERVICE_URL);
  return z.object({ AUTH_SERVICE_URL: z.string().url() }).parse({ AUTH_SERVICE_URL: value });
}
