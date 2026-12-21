/**
 * A chave de acesso da pessoa (ADR 0060): o que o auth, a API, o MCP e os clientes precisam ler iguais. E JS de verdade,
 * por isso tem o subpath `@repo/contracts/access-key`.
 */

/** O prefixo que distingue a chave de acesso de um JWT de sessao e da chave de dispositivo (`bdk_`). */
export const ACCESS_KEY_PREFIX = "bak_";

/** O cabecalho em que o auth diz a API com que credencial a pessoa entrou. Quem exige sessao recusa os outros. */
export const CREDENTIAL_HEADER = "x-auth-credential";
export const CREDENTIALS = ["session", "access-key", "device-key", "share-link", "run-token"] as const;
export type Credential = (typeof CREDENTIALS)[number];

/**
 * A execucao do agente que escreve (ADR 0053 e 0061): o que ela cria fica com este id. Quem chama com token por execucao pelo
 * auth nao o manda: o auth descarta o do cliente e preenche com o do token.
 */
export const RUN_HEADER = "x-braid-run-id";

/**
 * O cabecalho em que o auth diz a API que a pessoa e administradora (#488), com o valor `true`, conferido a cada pedido. So a
 * sessao o leva: chave de acesso, chave de dispositivo, link da agenda e chamador interno sao sempre pessoa comum.
 */
export const ADMIN_HEADER = "x-auth-admin";

/** O nome de uma chave de acesso. */
export const ACCESS_KEY_NAME_MAX_LENGTH = 80;

export interface AccessKeyRoute {
  method: "GET" | "POST" | "PUT" | "PATCH";
  /** O caminho como a API o declara (`/api/tasks/:taskId`). */
  path: string;
}

/**
 * O alcance da chave de acesso e do token por execucao (ADR 0061): exatamente as rotas da API que as ferramentas do MCP do app chamam. A lista e fechada: rota
 * nova nasce fechada para a chave. O auth a confere antes de repassar e a API confere de novo na rota declarada.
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

/** Um `:parametro` da lista casa um segmento; o resto e literal. */
const patterns = ACCESS_KEY_ROUTES.map((route) => ({
  method: route.method,
  pattern: new RegExp(`^${route.path.replace(/:\w+/g, "[^/]+")}/?$`),
}));

/** O caminho (ja normalizado, sem query) que o metodo pede esta no alcance da chave de acesso? */
export function accessKeyAllows(method: string, pathname: string): boolean {
  return patterns.some((entry) => entry.method === method && entry.pattern.test(pathname));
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
