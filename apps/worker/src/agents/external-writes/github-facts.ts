import type { GithubFacts } from "./github-catalog";

/** A API REST do GitHub, a mesma da conferencia da chave. */
export const GITHUB_API_URL = "https://api.github.com";

const LOOKUP_TIMEOUT_MS = 10_000;
const REVIEW_PAGES = 20;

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
  /** O status e o corpo de um 200; `undefined`: nao houve resposta. */
  async function ask(path: string): Promise<{ status: number; body?: unknown } | undefined> {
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
      return { status: response.status };
    }
    return { status: response.status, body: await response.json().catch(() => undefined) };
  }
  const read = async (path: string): Promise<unknown> => (await ask(path))?.body;

  return {
    async defaultBranch(repository) {
      const found = (await read(`/repos/${repository}`)) as { default_branch?: unknown } | undefined;
      return typeof found?.default_branch === "string" ? found.default_branch : undefined;
    },
    async pullRequestHead(repository, number) {
      const found = (await read(`/repos/${repository}/pulls/${number}`)) as
        | { head?: { ref?: unknown; sha?: unknown; repo?: { full_name?: unknown } | null }; base?: { ref?: unknown } }
        | undefined;
      const branch = found?.head?.ref;
      const from = found?.head?.repo?.full_name;
      const sha = found?.head?.sha;
      const base = found?.base?.ref;
      if (typeof branch !== "string" || typeof from !== "string") return undefined;
      return { repository: from.toLowerCase(), branch, ...(typeof sha === "string" ? { sha } : {}), ...(typeof base === "string" ? { base } : {}) };
    },
    async pendingReviewCommit(repository, number) {
      // A lista vem da mais antiga para a mais nova, e so a revisao pendente de quem pede aparece nela.
      for (let page = 1; page <= REVIEW_PAGES; page += 1) {
        const found = await read(`/repos/${repository}/pulls/${number}/reviews?per_page=100&page=${page}`);
        if (!Array.isArray(found)) return undefined;
        const pending = (found as { state?: unknown; commit_id?: unknown }[]).find((review) => review.state === "PENDING");
        if (pending) return typeof pending.commit_id === "string" ? pending.commit_id : undefined;
        if (found.length < 100) return undefined;
      }
      return undefined;
    },
    async refCommit(repository, ref) {
      const found = await ask(`/repos/${repository}/commits/${ref.split("/").map(encodeURIComponent).join("/")}`);
      // O GitHub responde 422 para uma referencia que nao existe.
      if (found?.status === 404 || found?.status === 422) return null;
      const sha = (found?.body as { sha?: unknown } | undefined)?.sha;
      return typeof sha === "string" ? sha : undefined;
    },
  };
}
