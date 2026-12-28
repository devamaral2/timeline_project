/**
 * A chave de acesso da pessoa (ADR 0060): o que o auth, a API, o MCP e os clientes precisam ler iguais. E JS de verdade,
 * por isso tem o subpath `@repo/contracts/access-key`.
 */

/** O prefixo que distingue a chave de acesso de um JWT de sessao e da chave de dispositivo (`bdk_`). */
export const ACCESS_KEY_PREFIX = "bak_";

/** Com que credencial a pessoa entrou, como o cracha do auth a diz a API (ADR 0070). Quem exige sessao recusa as outras. */
export const CREDENTIALS = ["session", "access-key", "device-key", "share-link", "run-token"] as const;
export type Credential = (typeof CREDENTIALS)[number];

/** O nome de uma chave de acesso. */
export const ACCESS_KEY_NAME_MAX_LENGTH = 80;

export interface AccessKeyRoute {
  method: "GET" | "POST" | "PUT" | "PATCH";
  /** O caminho como a API o declara (`/api/tasks/:taskId`). */
  path: string;
}

/**
 * O alcance da chave de acesso e do token por execucao (ADR 0061), que tambem abre `RUN_DELETE_ROUTES`: exatamente as rotas da
 * API que as ferramentas do MCP do app chamam. A lista e fechada: rota nova nasce fechada para a chave. O auth a confere antes de repassar e a API confere de novo na rota declarada.
 * `apps/mcp` tem um teste que falha quando uma ferramenta chama rota fora daqui (ou quando sobra rota que nenhuma chama).
 */
export const ACCESS_KEY_ROUTES: readonly AccessKeyRoute[] = [
  { method: "GET", path: "/api/tasks" },
  { method: "POST", path: "/api/tasks" },
  { method: "GET", path: "/api/tasks/tracked" },
  { method: "GET", path: "/api/tasks/:taskId" },
  { method: "PATCH", path: "/api/tasks/:taskId" },
  { method: "POST", path: "/api/tasks/daily-reading/whatsapp-summary" },
  { method: "POST", path: "/api/tasks/sleep-night" },
  { method: "POST", path: "/api/tasks/workout" },
  { method: "POST", path: "/api/agent/changes" },
  { method: "GET", path: "/api/artifacts" },
  { method: "POST", path: "/api/artifacts" },
  { method: "GET", path: "/api/artifacts/:artifactId" },
  { method: "PATCH", path: "/api/artifacts/:artifactId" },
  { method: "GET", path: "/api/recurrences" },
  { method: "POST", path: "/api/recurrences" },
  { method: "GET", path: "/api/recurrences/:recurrenceId" },
  { method: "PATCH", path: "/api/recurrences/:recurrenceId" },
  { method: "GET", path: "/api/projects" },
  { method: "POST", path: "/api/projects" },
  { method: "GET", path: "/api/places" },
  { method: "POST", path: "/api/requests/scheduled" },
  { method: "GET", path: "/api/requests/scheduled/:taskId" },
  { method: "PUT", path: "/api/requests/:requestId/project" },
  { method: "PUT", path: "/api/requests/:requestId/skip-review" },
];

/** O que so o token por execucao abre, alem da lista acima: apagar (ADR 0102). A chave de acesso nunca apaga. */
export const RUN_DELETE_ROUTES: readonly { method: "DELETE"; path: string }[] = [
  { method: "DELETE", path: "/api/tasks/:taskId" },
  { method: "DELETE", path: "/api/artifacts/:artifactId" },
  { method: "DELETE", path: "/api/recurrences/:recurrenceId" },
];

/**
 * O pedido do worker ao MCP do app para mostrar as ferramentas de apagar: so quando a pessoa ligou Apagar no agente (ADR 0102). O
 * auth o repassa so com o token por execucao; o valor e sempre `RUN_DELETE_ALLOWED`.
 */
export const RUN_DELETE_HEADER = "x-braid-run-delete";
export const RUN_DELETE_ALLOWED = "allowed";

/** Um `:parametro` da lista casa um segmento; o resto e literal. */
const patternsOf = (routes: readonly { method: string; path: string }[]) =>
  routes.map((route) => ({ method: route.method, pattern: new RegExp(`^${route.path.replace(/:\w+/g, "[^/]+")}/?$`) }));
const accessKeyPatterns = patternsOf(ACCESS_KEY_ROUTES);
const runDeletePatterns = patternsOf(RUN_DELETE_ROUTES);

/** O caminho (ja normalizado, sem query) que o metodo pede esta no alcance da chave de acesso? */
export function accessKeyAllows(method: string, pathname: string): boolean {
  return accessKeyPatterns.some((entry) => entry.method === method && entry.pattern.test(pathname));
}

/** O alcance do token por execucao: o da chave de acesso e apagar. */
export function runTokenAllows(method: string, pathname: string): boolean {
  return accessKeyAllows(method, pathname) || runDeletePatterns.some((entry) => entry.method === method && entry.pattern.test(pathname));
}

/** O caminho do MCP do app, o mesmo no auth (o endereco publico) e no `apps/mcp`. */
export const MCP_PATH = "/mcp";

/**
 * O teto do corpo de um pedido ao MCP, igual no auth e no `apps/mcp`. As rotas de escrita de `ACCESS_KEY_ROUTES` aceitam o
 * mesmo no auth: o que coube na ida ao MCP cabe na volta a API.
 */
export const MCP_BODY_LIMIT_BYTES = 256 * 1024;

/** Uma chave de acesso como a lista a mostra. A chave inteira nunca volta aqui. */
export interface AccessKeySummary {
  id: string;
  name: string;
  /** Os 4 ultimos caracteres da chave, para a pessoa reconhece-la. */
  lastFour: string;
  createdAt: string;
  /** `null` quando nao vence. Vencida continua na lista, para a pessoa ver e revogar. */
  expiresAt: string | null;
  /** `null` quando nunca foi usada. */
  lastUsedAt: string | null;
}

/** A resposta da criacao: o unico momento em que a chave inteira existe. */
export interface CreatedAccessKey extends AccessKeySummary {
  key: string;
}

/*
 * O que a tela Chaves de acesso, no web e no Android, oferece: daqui saem a ordem e os textos, para os dois ficarem iguais
 * caractere por caractere. `docs/runbook/mcp.md` mostra os mesmos blocos, e um teste do web confere.
 */

/** A validade que a pessoa pode escolher, na ordem da tela; a primeira e a padrao. `days: null` nao vence. */
export const ACCESS_KEY_VALIDITY_OPTIONS = [
  { value: "never", label: "Não vence", days: null },
  { value: "30-days", label: "30 dias", days: 30 },
  { value: "90-days", label: "90 dias", days: 90 },
  { value: "1-year", label: "1 ano", days: 365 },
] as const;

/** O que fica no lugar da chave na configuracao pronta depois da criacao: a chave inteira nao volta. */
export const MCP_KEY_PLACEHOLDER = "COLE_SUA_CHAVE_AQUI";

export interface McpSetup {
  id: "claude-code" | "codex" | "other";
  /** O nome do agente, na tela. */
  title: string;
  /** Onde a pessoa cola o bloco. */
  instruction: string;
  /** O que o botao de copiar leva. */
  text: string;
}

/** A configuracao pronta do MCP para cada agente, na ordem da tela. `key: null` poe o espaco reservado. */
export function mcpSetups(mcpUrl: string, key: string | null): McpSetup[] {
  const authorization = `Bearer ${key ?? MCP_KEY_PLACEHOLDER}`;
  return [
    {
      id: "claude-code",
      title: "Claude Code",
      instruction: "Cole no terminal e aperte Enter. Se já existir um “braid”, apague antes com: claude mcp remove --scope user braid",
      text: `claude mcp add --transport http --scope user braid ${mcpUrl} --header 'Authorization: ${authorization}'`,
    },
    {
      id: "codex",
      title: "Codex",
      instruction: "Cole no fim do arquivo ~/.codex/config.toml e abra o Codex de novo. Se já existir [mcp_servers.braid], troque o bloco antigo por este.",
      text: `[mcp_servers.braid]\nurl = "${mcpUrl}"\nhttp_headers = { Authorization = "${authorization}" }`,
    },
    {
      id: "other",
      title: "Outro agente",
      instruction: "No seu agente, adicione um servidor MCP com este endereço, este transporte e este cabeçalho.",
      text: `Endereço: ${mcpUrl}\nTransporte: Streamable HTTP\nCabeçalho: Authorization: ${authorization}`,
    },
  ];
}
