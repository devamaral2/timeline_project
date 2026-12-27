import { MAX_SKILL_FILE_BYTES, SkillError } from "@repo/domain";
import type { RepositoryTree, SkillRepository } from "../../features/person-skills/skill-folder";

const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
/** Os unicos enderecos que a instalacao abre, tambem quando o GitHub manda para outro (o repositorio que mudou de nome). */
const HOSTS: ReadonlySet<string> = new Set([new URL(API).host, new URL(RAW).host]);
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 2;
const MAX_TREE_BYTES = 10 * 1024 * 1024;

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
/** `100644` e `100755`: arquivo. Link (`120000`) e submodulo (`160000`) nunca entram. */
const FILE_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);

interface GitTree {
  sha: string;
  truncated: boolean;
  tree: { path: string; mode: string; type: string; sha: string; size?: number }[];
}

/** Le o corpo ate o teto, sem confiar no tamanho que a resposta diz; `undefined` quando passa. */
async function readLimited(response: Response, limit: number): Promise<Uint8Array | undefined> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** O GitHub pela API publica, sem conta nem chave: so repositorio publico, e nada da pessoa vai no pedido. */
export class GithubSkillRepository implements SkillRepository {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async commit(repository: string, ref = "HEAD"): Promise<string> {
    const body = await this.read(`${API}/repos/${repository}/commits/${encodeURIComponent(ref)}`, 1024, "application/vnd.github.sha");
    const commit = new TextDecoder().decode(body);
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new SkillError("skill_github_unavailable");
    return commit;
  }

  async tree(repository: string, commit: string, path: string): Promise<RepositoryTree> {
    // `commit:pasta` le so a pasta: e o que deixa instalar de um repositorio grande demais para ler inteiro.
    const target = path === "" ? commit : encodeURIComponent(`${commit}:${path}`);
    const body = await this.read(`${API}/repos/${repository}/git/trees/${target}?recursive=1`, MAX_TREE_BYTES, "application/vnd.github+json");
    if (!body) throw new SkillError("skill_repository_too_large");
    const { sha, truncated, tree } = JSON.parse(new TextDecoder().decode(body)) as GitTree;
    if (truncated) throw new SkillError("skill_repository_too_large");
    const full = (inner: string) => (path === "" ? inner : `${path}/${inner}`);
    return {
      files: tree.filter((entry) => entry.type === "blob" && FILE_MODES.has(entry.mode)).map((entry) => ({ path: full(entry.path), sha: entry.sha, size: entry.size ?? 0 })),
      folders: new Map([[path, sha], ...tree.filter((entry) => entry.type === "tree").map((entry) => [full(entry.path), entry.sha] as const)]),
    };
  }

  async text(repository: string, commit: string, path: string): Promise<string | undefined> {
    const body = await this.read(`${RAW}/${repository}/${commit}/${encodePath(path)}`, MAX_SKILL_FILE_BYTES);
    if (!body || body.includes(0)) return undefined;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch {
      return undefined;
    }
  }

  private async read(address: string, limit: number, accept = "*/*"): Promise<Uint8Array | undefined> {
    try {
      const response = await this.follow(address, accept);
      if (response.ok) return await readLimited(response, limit);
      await response.body?.cancel();
      // 409: repositorio vazio. 422: nao ha esse ramo.
      if ([404, 409, 422, 451].includes(response.status)) throw new SkillError("skill_source_not_found");
      if (response.status === 403 || response.status === 429) throw new SkillError("skill_github_busy");
      throw new SkillError("skill_github_unavailable");
    } catch (error) {
      if (error instanceof SkillError) throw error;
      throw new SkillError("skill_github_unavailable");
    }
  }

  private async follow(address: string, accept: string): Promise<Response> {
    let url = new URL(address);
    for (let hop = 0; ; hop++) {
      const response = await this.fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept, "user-agent": "timeline-api" } });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (!location) return response;
      await response.body?.cancel();
      url = new URL(location, url);
      if (hop >= MAX_REDIRECTS || url.protocol !== "https:" || !HOSTS.has(url.host)) throw new SkillError("skill_github_unavailable");
    }
  }
}
