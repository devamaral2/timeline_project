import type { VaultKeyName } from "@repo/contracts/vault";

/**
 * `unreachable`: o servico nao disse nem sim nem nao (rede, prazo, limite de pedidos, erro dele). Vale tentar de novo.
 * `unusable`: a API personalizada (ADR 0098) respondeu, mas o cadastro dela nao serve. Repetir nao muda nada.
 */
export type VaultCheckResult = "accepted" | "refused" | "unreachable" | "unusable";

export interface VaultKeyChecker {
  /** Nunca lanca, e nada do que o servico respondeu sai daqui: um provedor pode devolver a chave na mensagem de erro. */
  check(name: string, value: string, userId: string): Promise<VaultCheckResult>;
}

interface Probe {
  /** Fixo no codigo. So o do ai-memory vem da configuracao da instalacao (decisao 4 da spec #435). */
  url: string | undefined;
  headers: (key: string) => Record<string, string>;
  method?: "POST";
  body?: string;
  /** Status fora de 2xx que tambem provam que a chave vale. */
  alsoAccepted?: readonly number[];
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

/** A chamada mais barata de cada servico que exige a chave. Nenhuma gasta credito nem muda nada. */
const PROBES: Readonly<Record<VaultKeyName, Probe>> = {
  openrouter: { url: "https://openrouter.ai/api/v1/key", headers: bearer },
  anthropic: {
    url: "https://api.anthropic.com/v1/models?limit=1",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
  },
  openai: { url: "https://api.openai.com/v1/models", headers: bearer },
  composio: { url: "https://backend.composio.dev/api/v3.1/connected_accounts?limit=1", headers: (key) => ({ "x-api-key": key }) },
  // O Exa nao tem rota de conferencia: uma busca de corpo vazio confere a chave antes do corpo. 400 e a chave aceita, sem busca
  // nem cobranca, e 402 e a chave certa de uma conta sem credito.
  exa: {
    url: "https://api.exa.ai/search",
    method: "POST",
    body: "{}",
    headers: (key) => ({ "x-api-key": key, "content-type": "application/json" }),
    alsoAccepted: [400, 402],
  },
  firecrawl: { url: "https://api.firecrawl.dev/v2/team/credit-usage", headers: bearer },
  github: { url: "https://api.github.com/user", headers: (key) => ({ ...bearer(key), "user-agent": "braid-vault" }) },
  // O ai-memory fala MCP: o `initialize` e o primeiro pedido de qualquer cliente.
  "ai-memory": {
    url: undefined,
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "braid-vault", version: "1" } },
    }),
    headers: (key) => ({ ...bearer(key), "content-type": "application/json", accept: "application/json, text/event-stream" }),
  },
};

export const VAULT_CHECK_TIMEOUT_MS = 5_000;

export interface HttpKeyCheckerOptions {
  /** O endereco do ai-memory desta instalacao (o de `config/mcp.json`). Sem ele, a chave dele nao pode ser conferida. */
  aiMemoryUrl?: string;
  /** So dos testes: troca o endereco fixo de um servico pelo de um de mentira. Nada do ambiente chega aqui. */
  endpoints?: Partial<Record<VaultKeyName, string>>;
  timeoutMs?: number;
  /**
   * A conferencia dos provedores do catalogo (spec #434), para o nome que nao e de servico. E do contexto `agents`, que carrega
   * o pi: o `main.ts` a entrega. `userId` e a dona da chave, que tem o endereco das APIs personalizadas dela (ADR 0098).
   */
  providers?: (name: string, value: string, userId: string) => Promise<VaultCheckResult>;
}

export function createHttpKeyChecker(options: HttpKeyCheckerOptions = {}): VaultKeyChecker {
  return {
    async check(name, value, userId) {
      if (!Object.hasOwn(PROBES, name)) {
        try {
          return (await options.providers?.(name, value, userId)) ?? "unreachable";
        } catch {
          return "unreachable";
        }
      }
      const probe = PROBES[name as VaultKeyName];
      const url = options.endpoints?.[name as VaultKeyName] ?? probe.url ?? (name === "ai-memory" ? options.aiMemoryUrl : undefined);
      if (!url) return "unreachable";
      try {
        const response = await fetch(url, {
          method: probe.method ?? "GET",
          headers: probe.headers(value),
          body: probe.body,
          // Um redirecionamento levaria o cabecalho com a chave a outro endereco.
          redirect: "error",
          signal: AbortSignal.timeout(options.timeoutMs ?? VAULT_CHECK_TIMEOUT_MS),
        });
        await response.body?.cancel().catch(() => undefined);
        return resultOf(probe, response);
      } catch {
        return "unreachable";
      }
    },
  };
}

function resultOf(probe: Probe, response: Response): VaultCheckResult {
  if (response.ok || probe.alsoAccepted?.includes(response.status)) return "accepted";
  // O GitHub usa 403 tambem para o limite de pedidos.
  if (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0") return "unreachable";
  return response.status === 401 || response.status === 403 ? "refused" : "unreachable";
}
