import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** SO PARA TESTES: a parte da API REST do GitHub que a regra consulta (a branch principal e o head de um PR). */
export interface FakeGithubApiOptions {
  /** `dono/repositorio` e a branch principal dele; padrao: `ana/app` em `main`. */
  repositories?: Record<string, string>;
  /** `dono/repositorio#numero` e o head do PR; `sha`, o commit dele. */
  pulls?: Record<string, { repository: string; branch: string; sha?: string }>;
  /** Todo pedido responde este status. */
  status?: number;
}

export async function startFakeGithubApi({ repositories = { "ana/app": "main" }, pulls = {}, status }: FakeGithubApiOptions = {}) {
  const requests: { path: string; authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push({ path, authorization: request.headers.authorization });
    const json = (code: number, body: unknown) => response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (status !== undefined) return void response.writeHead(status, status === 301 ? { location: `/moved${path}` } : {}).end();
    const [, owner, repo, pull] = /^\/repos\/([^/]+)\/([^/]+)(?:\/pulls\/(\d+))?$/.exec(path) ?? [];
    const head = pulls[`${owner}/${repo}#${pull}`];
    if (pull) return void (head ? json(200, { head: { ref: head.branch, sha: head.sha, repo: { full_name: head.repository } } }) : json(404, {}));
    const principal = repositories[`${owner}/${repo}`];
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
