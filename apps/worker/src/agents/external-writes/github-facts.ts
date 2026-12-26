import type { GithubFacts } from "./github-catalog";

/** A API REST do GitHub, a mesma da conferencia da chave. */
export const GITHUB_API_URL = "https://api.github.com";

const LOOKUP_TIMEOUT_MS = 10_000;

export interface GithubFactsOptions {
  apiUrl: string;
  /** A chave da pessoa, so no cabecalho. */
  token: string;
  /** O erro a lancar quando o GitHub recusa a chave (401). */
  refused(): Promise<Error | undefined>;
  signal?: AbortSignal;
}

/**
 * O que a regra pergunta ao GitHub. Qualquer resposta que nao seja um 200 entendido (fora do ar, sem acesso, renomeado) volta
 * como "nao sei", e a chamada pergunta a pessoa. Sem redirecionamento: ele levaria a chave a outro endereco, e a resposta de um
 * repositorio renomeado nao seria a do destino da chamada.
 */
export function createGithubFacts({ apiUrl, token, refused, signal }: GithubFactsOptions): GithubFacts {
  async function read(path: string): Promise<unknown> {
    const timeout = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${apiUrl}${path}`, {
        headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "braid-worker" },
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      signal?.throwIfAborted();
      return undefined;
    }
    if (response.status === 401) {
      const refusal = await refused();
      if (refusal) throw refusal;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    return response.json().catch(() => undefined);
  }

  return {
    async defaultBranch(repository) {
      const found = (await read(`/repos/${repository}`)) as { default_branch?: unknown } | undefined;
      return typeof found?.default_branch === "string" ? found.default_branch : undefined;
    },
    async pullRequestHead(repository, number) {
      const found = (await read(`/repos/${repository}/pulls/${number}`)) as { head?: { ref?: unknown; sha?: unknown; repo?: { full_name?: unknown } | null } } | undefined;
      const branch = found?.head?.ref;
      const from = found?.head?.repo?.full_name;
      const sha = found?.head?.sha;
      return typeof branch === "string" && typeof from === "string" ? { repository: from.toLowerCase(), branch, ...(typeof sha === "string" ? { sha } : {}) } : undefined;
    },
  };
}
