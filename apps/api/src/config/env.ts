import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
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
  JEV_API_KEY: z.string().min(1).optional(),
  // Busca na internet dos agentes pi (`web_search`, `fetch_page`; ADR 0038): a chave do Tavily. Sem ela a busca fica
  // indisponivel e o agente le o motivo; nada mais deixa de funcionar.
  TAVILY_API_KEY: z.string().min(1).optional(),
  OPENROUTER_MODEL: z.string().min(1).optional(),
  // Modelo dos agentes de entidade (ADR 003), em chamadas estruturadas. Sem valor, cai no OPENROUTER_MODEL.
  OPENROUTER_PROCESS_MODEL: z.string().min(1).optional(),
  // Raciocinio do fallback escolhido (`fallback: <pedido>`), mostrado na aba "Processo" do chat. `off`
  // desliga. Os outros agentes nunca pensam: cada chamada leva ~1 s.
  OPENROUTER_PROCESS_REASONING: z.enum(["off", "low", "medium", "high"]).default("low"),
  // Rota do Hermes (ADR 004): `POST /api/requests/hermes`. Desligada por padrao; ligada exige a chave do Hermes.
  AI_AUTOMATION: z.enum(["off", "on"]).default("off"),
  HERMES_URL: z.string().url().default("http://127.0.0.1:8642"),
  HERMES_API_KEY: z.string().min(1).optional(),
  // Qual Hermes a worktree chama (ADR 0033): `local` e o container do computador; `producao` e o da VPS, pelo tunel.
  // Nos dois casos a chave e `HERMES_API_KEY`. Em producao a API ignora isto.
  HERMES_TARGET: z.enum(["local", "producao"]).default("local"),
  // Dono da configuracao editavel do agente (ADR 0004). Sem valor, ninguem altera a configuracao.
  AGENT_CONFIG_OWNER_USER_ID: z.string().min(1).optional(),
  // Pasta de skills e agentes compartilhada com o Hermes (ADR 0005). Sem valor, vale o padrao de fabrica.
  AGENT_FILES_DIR: z.string().min(1).optional(),
  // Modo modelo do chat (ADR 0019): `POST /api/requests/model`. Cada chave liga um provedor no seletor (o OpenRouter
  // usa a `OPENROUTER_API_KEY` de cima); sem nenhuma, as rotas do modo respondem 404.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  // OpenCode Go (ADR 0038): liga o provedor `opencode_go`; no pi o provedor se chama `opencode-go`.
  OPENCODE_GO_API_KEY: z.string().min(1).optional(),
  // O MCP da agenda (apps/mcp), pelo qual o modelo le, cria e edita as entidades do dono. Sem o token, o modelo so
  // conversa. Sem a URL, vale a porta local do MCP (`MCP_PORT`).
  MCP_URL: z.string().url().optional(),
  // O endereco do MCP que cada pedido ao Hermes leva consigo, visto de onde o Hermes roda (ADR 0033): dentro do
  // cluster, dentro do Docker local ou pela tailnet. `off` desliga o envio.
  HERMES_MCP_URL: z.string().url().optional(),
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
  // Quem atende os pedidos de chat (spec #321, ADR 0038): `pi` roda os agentes de perfil numa sessao do pi; `hermes` e o
  // caminho de antes. Sem valor: `pi` so com `NODE_ENV=development` (o `pnpm dev` e as worktrees) e `hermes` no resto (producao e testes), ate a virada.
  AGENT_RUNTIME: z.enum(["pi", "hermes"]).optional(),
  // O dono das integracoes (e-mail, WhatsApp): so ele ve e pareia a ponte do WhatsApp e recebe o aviso da queda (ADR 0038).
  AGENT_OWNER_USER_ID: z.string().min(1).optional(),
  // O Gmail do dono, so de leitura (escopo `gmail.readonly`), para o perfil `email` (ADR 0038): o cliente OAuth e o token
  // de longa duracao vem do 1Password. Sem os tres, as ferramentas de e-mail dizem que a caixa nao esta ligada.
  GMAIL_CLIENT_ID: z.string().min(1).optional(),
  GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
  GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
  // A ponte do WhatsApp (ADR 0038): uma conexao Baileys so de leitura, dentro da API, uma por ambiente. Desligada por
  // padrao. Cada banco pareado e outro aparelho conectado ao WhatsApp do dono: ligue so no ambiente que precisa.
  // Sem diferenciar maiusculas; um valor que nao e nenhum dos dois desliga, em vez de impedir a API de subir.
  WHATSAPP_BRIDGE: z.preprocess((value) => (typeof value === "string" ? value.trim().toLowerCase() : value), z.enum(["off", "on"]).catch("off")).default("off"),
  // Quantos dias o texto das mensagens recebidas fica guardado (1 a 30).
  WHATSAPP_RETENTION_DAYS: z.coerce.number().int().min(1).max(30).catch(7).default(7),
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

export function getServerEnv(
  source?: Record<string, string | undefined>,
  tailnetAddress: () => string | undefined = tailscaleAddress,
): ServerEnv {
  const read = (key: keyof ServerEnv) => orUndefined(source?.[key] ?? process.env[key]);
  const nodeEnv = source?.NODE_ENV ?? process.env.NODE_ENV;
  const mcpPort = orUndefined(source?.MCP_PORT ?? process.env.MCP_PORT);
  const productionHermes = read("HERMES_TARGET") === "producao" && nodeEnv !== "production";
  const explicitHermesMcpUrl = read("HERMES_MCP_URL");

  return serverSchema.parse({
    API_PORT: read("API_PORT"),
    API_HOST: read("API_HOST"),
    AUTH_INTERNAL_SERVICE_KEY: read("AUTH_INTERNAL_SERVICE_KEY"),
    OPENROUTER_API_KEY: read("OPENROUTER_API_KEY"),
    JEV_API_KEY: read("JEV_API_KEY"),
    TAVILY_API_KEY: read("TAVILY_API_KEY"),
    OPENROUTER_MODEL: read("OPENROUTER_MODEL"),
    OPENROUTER_PROCESS_MODEL: read("OPENROUTER_PROCESS_MODEL"),
    OPENROUTER_PROCESS_REASONING: read("OPENROUTER_PROCESS_REASONING"),
    AI_AUTOMATION: read("AI_AUTOMATION"),
    // Em producao a API ignora o alvo: o Hermes dela e sempre o do cluster.
    HERMES_TARGET: nodeEnv === "production" ? "local" : read("HERMES_TARGET"),
    HERMES_URL: productionHermes ? PRODUCTION_HERMES_TUNNEL_URL : read("HERMES_URL"),
    HERMES_API_KEY: read("HERMES_API_KEY"),
    AGENT_CONFIG_OWNER_USER_ID: read("AGENT_CONFIG_OWNER_USER_ID"),
    AGENT_FILES_DIR: read("AGENT_FILES_DIR"),
    ANTHROPIC_API_KEY: read("ANTHROPIC_API_KEY"),
    OPENAI_API_KEY: read("OPENAI_API_KEY"),
    OPENCODE_GO_API_KEY: read("OPENCODE_GO_API_KEY"),
    MCP_URL: read("MCP_URL") ?? localMcpUrl(mcpPort),
    // `off` desliga a linha do MCP (o pedido volta ao MCP do `config.yaml` do Hermes) sem novo deploy.
    HERMES_MCP_URL: explicitHermesMcpUrl === HERMES_MCP_OFF ? undefined : explicitHermesMcpUrl ?? (productionHermes
      ? tailnetMcpUrl(tailnetAddress(), mcpPort)
      : hermesMcpUrl({ nodeEnv, hermesUrl: read("HERMES_URL"), clusterMcpUrl: read("MCP_URL"), mcpPort })),
    MCP_TOKEN: read("MCP_TOKEN"),
    MCP_OWNER_USER_ID: read("MCP_OWNER_USER_ID"),
    BRAID_CLAUDE_CODE: read("BRAID_CLAUDE_CODE"),
    BRAID_CLAUDE_EXECUTABLE: read("BRAID_CLAUDE_EXECUTABLE"),
    BRAID_CLAUDE_CWD: read("BRAID_CLAUDE_CWD"),
    AGENT_RUNTIME: read("AGENT_RUNTIME"),
    AGENT_OWNER_USER_ID: read("AGENT_OWNER_USER_ID"),
    GMAIL_CLIENT_ID: read("GMAIL_CLIENT_ID"),
    GMAIL_CLIENT_SECRET: read("GMAIL_CLIENT_SECRET"),
    GMAIL_REFRESH_TOKEN: read("GMAIL_REFRESH_TOKEN"),
    WHATSAPP_BRIDGE: read("WHATSAPP_BRIDGE"),
    WHATSAPP_RETENTION_DAYS: read("WHATSAPP_RETENTION_DAYS"),
    NODE_ENV: read("NODE_ENV"),
  });
}

/** O runtime dos agentes neste ambiente: o escolhido, ou o padrao de cada ambiente (`pi` so no desenvolvimento). */
export function agentRuntimeOf(env: Pick<ServerEnv, "AGENT_RUNTIME" | "NODE_ENV">): "pi" | "hermes" {
  return env.AGENT_RUNTIME ?? (env.NODE_ENV === "development" ? "pi" : "hermes");
}

/** A porta do MCP de desenvolvimento quando a worktree nao tem a sua (`MCP_PORT`): a primeira da faixa 3900-3999. */
const DEFAULT_MCP_PORT = "3900";

/** Em desenvolvimento o MCP sobe no loopback, na porta da worktree. */
function localMcpUrl(port: string | undefined): string {
  return `http://127.0.0.1:${port ?? DEFAULT_MCP_PORT}/mcp`;
}

const HERMES_MCP_OFF = "off";

/** A ponta local do tunel ate a API do Hermes de producao (`ops/local/hermes-api-tunnel.service`). */
const PRODUCTION_HERMES_TUNNEL_URL = "http://127.0.0.1:18642";

/**
 * Um Hermes no cluster usa o MCP do cluster. Um Hermes no loopback, fora de producao, e o container local, um so
 * para todas as worktrees: de dentro dele o computador se chama `host.docker.internal`. Em outro endereco, nada.
 */
function hermesMcpUrl(input: { nodeEnv?: string; hermesUrl?: string; clusterMcpUrl?: string; mcpPort?: string }): string | undefined {
  const hermes = input.hermesUrl ?? "http://127.0.0.1:8642";
  if (!URL.canParse(hermes)) return undefined;
  const { hostname } = new URL(hermes);
  if (hostname.endsWith(".svc.cluster.local")) return input.clusterMcpUrl;
  if (input.nodeEnv === "production" || !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) return undefined;
  return `http://host.docker.internal:${input.mcpPort ?? DEFAULT_MCP_PORT}/mcp`;
}

/** O MCP desta worktree visto do Hermes de producao. Sem o Tailscale, nada: `hermesMcpTarget` barra o cliente. */
function tailnetMcpUrl(address: string | undefined, mcpPort: string | undefined): string | undefined {
  return address ? `http://${address}:${mcpPort ?? DEFAULT_MCP_PORT}/mcp` : undefined;
}

/**
 * O MCP que o cliente do Hermes manda em cada pedido. Para o Hermes de producao ele e obrigatorio: um pedido sem a
 * linha gravaria na agenda de producao, entao a API nao monta o cliente.
 */
export function hermesMcpTarget(env: ServerEnv): { url: string; token: string } | undefined {
  if (env.HERMES_MCP_URL && env.MCP_TOKEN) return { url: env.HERMES_MCP_URL, token: env.MCP_TOKEN };
  if (env.HERMES_TARGET !== "producao") return undefined;
  throw new Error(
    env.MCP_TOKEN
      ? "HERMES_TARGET=producao precisa do Tailscale ligado (interface tailscale0)."
      : "HERMES_TARGET=producao precisa do MCP_TOKEN, que assina o MCP desta worktree.",
  );
}

function tailscaleAddress(): string | undefined {
  return networkInterfaces().tailscale0?.find((address) => address.family === "IPv4")?.address;
}

/**
 * Um bind de loopback so aceita conexoes da propria maquina. Qualquer outro
 * valor expoe a API na rede, o que muda o que o servidor precisa fazer: e o
 * gatilho para ligar o CORS no `main.ts`.
 */
export function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

/** A raiz do monorepo, a partir de `src/config` ou de `dist/config`. */
const MONOREPO_ROOT = resolve(__dirname, "../../../..");

const databaseSchema = z.object({
  // O arquivo SQLite da API (ADR 0024). Sem valor, `.data/api.sqlite` na raiz do monorepo: cada worktree tem o seu.
  API_DATABASE_PATH: z.string().min(1).default(resolve(MONOREPO_ROOT, ".data/api.sqlite")),
});

export type DatabaseEnv = z.infer<typeof databaseSchema>;

export function getDatabaseEnv(source?: Record<string, string | undefined>): DatabaseEnv {
  const read = (key: keyof DatabaseEnv) => orUndefined(source?.[key] ?? process.env[key]);
  const env = databaseSchema.parse({ API_DATABASE_PATH: read("API_DATABASE_PATH") });
  return { API_DATABASE_PATH: resolve(MONOREPO_ROOT, env.API_DATABASE_PATH) };
}

const jobsSchema = z.object({
  // Os jobs passam quase todo o tempo esperando o provedor de IA: oito em paralelo deixam varias conversas e um
  // turno longo do Hermes rodarem juntos sem pesar na maquina.
  AI_JOBS_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(8),
  AI_JOBS_LEASE_MS: z.coerce.number().int().min(3000).max(3600000).default(60000),
  AI_JOBS_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(4),
  // De quanto em quanto tempo o worker olha a fila no banco.
  AI_JOBS_POLL_MS: z.coerce.number().int().min(50).max(60000).default(500),
});
export type JobsEnv = z.infer<typeof jobsSchema>;
export function getJobsEnv(source: Record<string, string | undefined> = process.env): JobsEnv {
  return jobsSchema.parse(Object.fromEntries(
    Object.keys(jobsSchema.shape).map((key) => [key, orUndefined(source[key])]),
  ));
}
