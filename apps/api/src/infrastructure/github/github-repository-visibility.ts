import type { RepositoryVisibilityLookup } from "../../features/external-repositories/external-repositories.usecase";

const GITHUB_API_URL = "https://api.github.com";
const LOOKUP_TIMEOUT_MS = 5000;

/**
 * Se um repositorio e publico, perguntado ao GitHub **sem chave** (a da pessoa so o worker abre). O `repository` ja vem
 * conferido (`dono/repositorio`). Sem redirecionamento: a resposta de um repositorio renomeado nao seria a do destino
 * escolhido. O limite sem chave e por endereco: estourado, a resposta e "nao sei" e a tela pede a confirmacao.
 */
export function createGithubRepositoryVisibility({ apiUrl = GITHUB_API_URL }: { apiUrl?: string } = {}): RepositoryVisibilityLookup {
  return {
    async lookup(repository) {
      try {
        const response = await fetch(`${apiUrl}/repos/${repository}`, {
          headers: { accept: "application/vnd.github+json", "user-agent": "braid-api" },
          redirect: "manual",
          signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        });
        if (response.status !== 200) {
          await response.body?.cancel();
          return response.status === 404 ? "not_public" : "unknown";
        }
        const found = (await response.json()) as { private?: unknown };
        if (found.private === false) return "public";
        return found.private === true ? "not_public" : "unknown";
      } catch {
        return "unknown";
      }
    },
  };
}
