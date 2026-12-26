import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** SO PARA TESTES: a parte da API REST do GitHub que a regra consulta (a branch principal, um PR, as revisoes e uma referencia). */
export interface FakeGithubApiOptions {
  /** `dono/repositorio` e a branch principal dele; padrao: `ana/app` em `main`. */
  repositories?: Record<string, string>;
  /** `dono/repositorio#numero` e o PR: o head, o commit dele, a branch de destino e o commit da revisao pendente. */
  pulls?: Record<string, { repository: string; branch: string; sha?: string; base?: string; pendingReview?: string }>;
  /** `dono/repositorio@heads/branch` ou `@tags/nome` e o commit da referencia. */
  refs?: Record<string, string>;
  /** Todo pedido responde este status. */
  status?: number;
}

export async function startFakeGithubApi({ repositories = { "ana/app": "main" }, pulls = {}, refs = {}, status }: FakeGithubApiOptions = {}) {
  const requests: { path: string; authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push({ path, authorization: request.headers.authorization });
    const json = (code: number, body: unknown) => response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (status !== undefined) return void response.writeHead(status, status === 301 ? { location: `/moved${path}` } : {}).end();
    const [, owner, repo, rest = ""] = /^\/repos\/([^/]+)\/([^/?]+)(\/[^?]*)?(?:\?.*)?$/.exec(path) ?? [];
    const [, pull, reviews] = /^\/pulls\/(\d+)(\/reviews)?$/.exec(rest) ?? [];
    const found = pulls[`${owner}/${repo}#${pull}`];
    if (reviews) return void (found ? json(200, found.pendingReview ? [{ state: "APPROVED", commit_id: "0".repeat(40) }, { state: "PENDING", commit_id: found.pendingReview }] : []) : json(404, {}));
    if (pull) {
      return void (found ? json(200, { head: { ref: found.branch, sha: found.sha, repo: { full_name: found.repository } }, base: { ref: found.base ?? "main" } }) : json(404, {}));
    }
    if (rest.startsWith("/commits/")) {
      const sha = refs[`${owner}/${repo}@${decodeURIComponent(rest.slice("/commits/".length))}`];
      return void (sha ? json(200, { sha }) : json(422, { message: "No commit found for SHA" }));
    }
    const principal = rest === "" ? repositories[`${owner}/${repo}`] : undefined;
    return void (principal ? json(200, { default_branch: principal }) : json(404, {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
