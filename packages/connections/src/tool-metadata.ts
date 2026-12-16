import type {
  ComposioToolAccess,
  ComposioToolDto,
  ComposioToolParamDto,
  ComposioToolkitDocLinks,
} from "@repo/contracts";

export const COMPOSIO_MCP_DOC_URL = "https://docs.composio.dev/docs/mcp";

export type { ComposioToolkitDocLinks };

/** Slugs exatos das ferramentas do Composio ja conectadas ao chat do Braid (`/email`). */
export const CHAT_ENABLED_TOOL_SLUGS: ReadonlySet<string> = new Set([
  "GMAIL_FETCH_EMAILS",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GMAIL_CREATE_EMAIL_DRAFT",
  "GMAIL_SEND_EMAIL",
]);

export interface RawToolClassificationInput {
  slug?: string | null;
  name?: string | null;
  tags?: readonly string[] | null;
  annotations?: {
    readOnlyHint?: boolean | null;
    destructiveHint?: boolean | null;
  } | null;
}

const DIRECT_SEND_TOKEN_PATTERN = /(?:^|[^A-Z0-9])(?:SEND|POST[_ ]MESSAGE|FORWARD|PUBLISH)(?:$|[^A-Z0-9])/;
const REPLY_TOKEN_PATTERN = /(?:^|[^A-Z0-9])REPLY(?:$|[^A-Z0-9])/;
const DRAFT_TOKEN_PATTERN = /(?:^|[^A-Z0-9])DRAFT(?:$|[^A-Z0-9])/;
const WRITE_TOKEN_PATTERN =
  /(?:^|[^A-Z0-9])(?:CREATE|UPDATE|DELETE|ADD|PATCH|REMOVE|MODIFY|DRAFT|EDIT|SET|INSERT|APPEND|TRASH|ARCHIVE)(?:$|[^A-Z0-9])/;

const ACCESS_ORDER: Record<ComposioToolAccess, number> = {
  read: 0,
  write: 1,
  send: 2,
};

/** Valida URL apenas com protocolo `http:` ou `https:`; devolve `null` para qualquer outro valor. */
export function sanitizeHttpUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Monta os links oficiais de documentacao no Composio (MCP e pagina do toolkit) e sanitiza
 * o endereco opcional do servico externo para aceitar apenas URLs `http:` ou `https:`.
 */
export function toolkitDocLinksOf(slug: string, appUrl?: string | null): ComposioToolkitDocLinks {
  return {
    composioMcpUrl: COMPOSIO_MCP_DOC_URL,
    composioToolkitUrl: `https://docs.composio.dev/toolkits/${encodeURIComponent(slug.trim().toLowerCase())}`,
    serviceAppUrl: sanitizeHttpUrl(appUrl),
  };
}

/** Indica se a ferramenta ja esta ligada ao chat do Braid. */
export function isToolEnabledInChat(slug: string): boolean {
  return CHAT_ENABLED_TOOL_SLUGS.has(slug.trim().toUpperCase());
}

/**
 * Classifica o nivel de acesso da ferramenta (`read`, `write`, `send`) a partir de
 * anotacoes/tags (`readOnlyHint` vs `destructiveHint`) e heuristicas por tokens de slug/nome.
 */
export function classifyToolAccess(tool: RawToolClassificationInput): ComposioToolAccess {
  const tags = new Set((tool.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean));
  const isReadOnly = tool.annotations?.readOnlyHint === true || tags.has("readonlyhint");
  const isDestructive = tool.annotations?.destructiveHint === true || tags.has("destructivehint");
  const hasWriteTag = isDestructive || tags.has("createhint") || tags.has("updatehint");

  if (isReadOnly && !isDestructive) return "read";

  const haystack = `${tool.slug ?? ""} ${tool.name ?? ""}`.toUpperCase();
  if (DIRECT_SEND_TOKEN_PATTERN.test(haystack)) return "send";
  if (REPLY_TOKEN_PATTERN.test(haystack) && !DRAFT_TOKEN_PATTERN.test(haystack)) return "send";
  if (hasWriteTag || WRITE_TOKEN_PATTERN.test(haystack)) return "write";
  return "read";
}

function formatParamType(schema: unknown): string {
  if (!schema || typeof schema !== "object") return "unknown";
  const record = schema as Record<string, unknown>;

  if (typeof record.type === "string") {
    if (record.type === "array") {
      if (record.items && typeof record.items === "object" && !Array.isArray(record.items)) {
        const itemType = formatParamType(record.items);
        if (itemType !== "unknown") return `${itemType}[]`;
      }
      return "array";
    }
    return record.type;
  }

  if (Array.isArray(record.type)) {
    const types = record.type.filter((item): item is string => typeof item === "string");
    const nonNull = types.filter((item) => item !== "null");
    const chosen = nonNull.length > 0 ? nonNull : types;
    if (chosen.length > 0) return [...new Set(chosen)].join(" | ");
  }

  const union = Array.isArray(record.anyOf)
    ? record.anyOf
    : Array.isArray(record.oneOf)
      ? record.oneOf
      : null;
  if (union) {
    const resolved = union
      .map((branch) => formatParamType(branch))
      .filter((item) => item !== "unknown" && item !== "null");
    if (resolved.length > 0) return [...new Set(resolved)].join(" | ");
  }

  if (Array.isArray(record.enum) && record.enum.length > 0) {
    if (record.enum.every((item) => typeof item === "string")) return "string";
    if (record.enum.every((item) => typeof item === "number")) return "number";
    return "enum";
  }

  return "unknown";
}

/**
 * Extrai os parametros de entrada do JSON Schema da tool, ordenando obrigatorios
 * antes dos opcionais e preservando a ordem original das propriedades em cada grupo.
 */
export function extractToolParams(inputParameters: unknown): ComposioToolParamDto[] {
  if (!inputParameters || typeof inputParameters !== "object") return [];
  const root = inputParameters as Record<string, unknown>;
  if (!root.properties || typeof root.properties !== "object" || Array.isArray(root.properties)) return [];

  const requiredSet = new Set(
    Array.isArray(root.required)
      ? root.required.filter((name): name is string => typeof name === "string")
      : [],
  );

  const params: ComposioToolParamDto[] = [];
  for (const [name, value] of Object.entries(root.properties as Record<string, unknown>)) {
    const prop = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    const rawDescription = prop && typeof prop.description === "string" ? prop.description.trim() : "";
    params.push({
      name,
      type: formatParamType(prop),
      required: requiredSet.has(name),
      description: rawDescription.length > 0 ? rawDescription : null,
    });
  }

  return params.sort((a, b) => Number(b.required) - Number(a.required));
}

/** Ordena ferramentas: ativas no chat primeiro, depois `read -> write -> send`, depois por slug. */
export function sortComposioTools(tools: readonly ComposioToolDto[]): ComposioToolDto[] {
  return [...tools].sort(
    (a, b) =>
      Number(b.enabledInChat) - Number(a.enabledInChat) ||
      ACCESS_ORDER[a.access] - ACCESS_ORDER[b.access] ||
      a.slug.localeCompare(b.slug, "en"),
  );
}
