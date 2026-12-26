import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createGithubCatalog, GITHUB_OPERATIONS, type GithubFacts, UNKNOWN_GITHUB } from "./github-catalog";

/** O GitHub de mentira: a principal de `ana/app` e a `main`; o head de cada PR esta na tabela. O resto nao se descobre. */
const facts: Pick<GithubFacts, "defaultBranch" | "pullRequestHead"> = {
  defaultBranch: async (repository) => (repository === "ana/app" ? "main" : undefined),
  pullRequestHead: async (repository, number) =>
    repository !== "ana/app"
      ? undefined
      : {
          7: { repository: "ana/app", branch: "agente/x" },
          8: { repository: "ana/app", branch: "feature" },
          9: { repository: "bia/app", branch: "agente/x" },
        }[number],
};
const catalog = createGithubCatalog({ ...UNKNOWN_GITHUB, ...facts });

const repo = { owner: "Ana", repo: "App" };
const file = (branch: string, path = "src/a.ts", more: Record<string, unknown> = {}) => ({ ...repo, branch, path, content: "x", message: "m", ...more });

/** `operacao nivel destino`, com `!` quando permissao nenhuma libera e `-` sem destino. */
async function classified(tool: string, args: Record<string, unknown>): Promise<string> {
  const { operation, level, destination, allowable } = await catalog.classify(tool, args);
  const where = destination ? `${destination.target}${destination.branch ? `@${destination.branch}` : ""}${destination.number ? `#${destination.number}` : ""}` : "-";
  return `${operation} ${level} ${where}${allowable ? "" : " !"}`;
}

describe("o catalogo do GitHub: operacao, destino e padrao de cada chamada", () => {
  it.each<[string, string, Record<string, unknown>, string]>([
    ["branch do agente", "create_branch", { ...repo, branch: "agente/x" }, "branch.create free ana/app@agente/x"],
    ["branch que nao e do agente", "create_branch", { ...repo, branch: "feature" }, "branch.create_other ask ana/app@feature"],
    ["o prefixo e exato", "create_branch", { ...repo, branch: "Agente/x" }, "branch.create_other ask ana/app@Agente/x"],
    ["prefixo sem nome depois", "create_branch", { ...repo, branch: "agente/" }, "branch.create_other ask ana/app !"],

    ["commit na branch do agente", "create_or_update_file", file("agente/x"), "commit.agent_branch free ana/app@agente/x"],
    ["commit na principal, que vem do GitHub", "create_or_update_file", file("main"), "commit.default_branch ask ana/app@main"],
    ["commit em outra branch", "create_or_update_file", file("release"), "commit.other_branch ask ana/app@release"],
    ["sem saber a principal, a branch do agente pergunta", "create_or_update_file", { ...file("agente/x"), repo: "outro" }, "commit.agent_branch free ana/outro@agente/x !"],
    ["branch que sobe de pasta", "create_or_update_file", file("agente/../main"), "commit.other_branch ask ana/app !"],
    ["a principal escrita como referencia", "create_or_update_file", file("refs/heads/main"), "commit.other_branch ask ana/app !"],
    ["a principal com `heads/`", "create_or_update_file", file("heads/main"), "commit.other_branch ask ana/app !"],
    ["sem branch", "create_or_update_file", { ...repo, path: "a", content: "x", message: "m" }, "commit.other_branch ask ana/app !"],
    ["`.github/` na branch do agente", "create_or_update_file", file("agente/x", ".github/workflows/ci.yml"), "commit.workflows ask ana/app@agente/x !"],
    ["`.github/` com outra caixa", "create_or_update_file", file("agente/x", ".GitHub/dependabot.yml"), "commit.workflows ask ana/app@agente/x !"],
    ["o proprio `.github`", "create_or_update_file", file("agente/x", ".github"), "commit.workflows ask ana/app@agente/x !"],
    ["`.github/` atras de uma barra", "create_or_update_file", file("agente/x", "/.github/x"), "commit.workflows ask ana/app@agente/x !"],
    ["caminho que sobe de pasta", "create_or_update_file", file("agente/x", "docs/../.github/x"), "commit.agent_branch free ana/app@agente/x !"],
    ["caminho com `./`", "create_or_update_file", file("agente/x", "./a.ts"), "commit.agent_branch free ana/app@agente/x !"],
    ["caminho com barra invertida para `.github`", "create_or_update_file", file("agente/x", ".github\\workflows\\ci.yml"), "commit.workflows ask ana/app@agente/x !"],
    ["caminho com barra invertida", "create_or_update_file", file("agente/x", "src\\a.ts"), "commit.agent_branch free ana/app@agente/x !"],
    // A API de conteudo recebe o caminho na URL sem escapar: o GitHub le `%2e` como ponto e corta no `?` e no `#`.
    ["`.github/` com o ponto escapado", "create_or_update_file", file("agente/x", "%2egithub/workflows/ci.yml"), "commit.workflows ask ana/app@agente/x !"],
    ["`.github/` com uma letra escapada", "create_or_update_file", file("agente/x", ".%47itHub%2Fworkflows/ci.yml"), "commit.workflows ask ana/app@agente/x !"],
    ["`.github` cortado por `?`", "create_or_update_file", file("agente/x", ".github?x"), "commit.workflows ask ana/app@agente/x !"],
    ["`.github` cortado por `#`", "create_or_update_file", file("agente/x", ".github#x"), "commit.workflows ask ana/app@agente/x !"],
    ["caminho que a URL cortaria", "create_or_update_file", file("agente/x", "src/a.ts?x"), "commit.agent_branch free ana/app@agente/x !"],
    ["escape torto", "create_or_update_file", file("agente/x", "docs/100%.md"), "commit.agent_branch free ana/app@agente/x !"],
    ["caminho com caractere de controle", "create_or_update_file", file("agente/x", ".git\nhub/workflows/ci.yml"), "commit.agent_branch free ana/app@agente/x !"],
    // Nas que mandam o caminho no corpo do pedido ele vale letra por letra.
    ["`%2e` num push vai como esta", "push_files", { ...repo, branch: "agente/x", message: "m", files: [{ path: "docs/100%.md", content: "1" }] }, "commit.agent_branch free ana/app@agente/x"],
    ["escrever atraves de um link simbolico", "create_or_update_file", file("agente/x", "link", { allow_symlink_write: true }), "commit.agent_branch free ana/app@agente/x !"],
    ["parametro desconhecido", "create_or_update_file", file("agente/x", "a", { force: true }), "commit.agent_branch free ana/app@agente/x !"],
    ["dono que nao e um nome", "create_or_update_file", { ...file("agente/x"), owner: "ana/bia" }, "commit.other_branch ask - !"],
    ["dono que nao e texto", "create_or_update_file", { ...file("agente/x"), owner: 7 }, "commit.other_branch ask - !"],

    ["push de arquivos", "push_files", { ...repo, branch: "agente/x", message: "m", files: [{ path: "a", content: "1" }] }, "commit.agent_branch free ana/app@agente/x"],
    ["um dos arquivos em `.github/`", "push_files", { ...repo, branch: "agente/x", message: "m", files: [{ path: "a", content: "1" }, { path: ".github/x", content: "2" }] }, "commit.workflows ask ana/app@agente/x !"],
    ["lista de arquivos que nao e lista", "push_files", { ...repo, branch: "agente/x", message: "m", files: "a" }, "commit.agent_branch free ana/app@agente/x !"],
    ["arquivo com campo desconhecido", "push_files", { ...repo, branch: "agente/x", message: "m", files: [{ path: "a", content: "1", mode: "120000" }] }, "commit.agent_branch free ana/app@agente/x !"],

    ["apagar arquivo na branch do agente", "delete_file", { ...repo, branch: "agente/x", path: "a", message: "m" }, "file.delete_agent_branch ask ana/app@agente/x"],
    ["apagar arquivo na principal", "delete_file", { ...repo, branch: "main", path: "a", message: "m" }, "file.delete_default_branch ask ana/app@main"],
    ["apagar arquivo em outra branch", "delete_file", { ...repo, branch: "release", path: "a", message: "m" }, "file.delete_other_branch ask ana/app@release"],
    ["apagar um workflow", "delete_file", { ...repo, branch: "agente/x", path: ".github/workflows/ci.yml", message: "m" }, "commit.workflows ask ana/app@agente/x !"],

    ["abrir o PR da branch do agente", "create_pull_request", { ...repo, head: "agente/x", base: "main", title: "t" }, "pull_request.create free ana/app@agente/x"],
    ["head com o proprio dono", "create_pull_request", { ...repo, head: "ana:agente/x", base: "main", title: "t" }, "pull_request.create free ana/app@agente/x"],
    ["head de um fork", "create_pull_request", { ...repo, head: "bia:agente/x", base: "main", title: "t" }, "pull_request.create_other ask ana/app !"],
    ["head com dois `:`", "create_pull_request", { ...repo, head: "ana:agente/x:main", base: "main", title: "t" }, "pull_request.create_other ask ana/app !"],
    ["abrir o PR de outra branch", "create_pull_request", { ...repo, head: "feature", base: "main", title: "t" }, "pull_request.create_other ask ana/app@feature"],

    ["atualizar o PR do agente", "update_pull_request", { ...repo, pullNumber: 7, title: "t" }, "pull_request.update free ana/app@agente/x#7"],
    ["atualizar o PR de outra branch", "update_pull_request", { ...repo, pullNumber: 8, title: "t" }, "pull_request.update_other ask ana/app#8"],
    ["o PR de um fork nao e do agente, mesmo com o prefixo", "update_pull_request", { ...repo, pullNumber: 9, title: "t" }, "pull_request.update_other ask ana/app#9"],
    ["PR que nao se le", "update_pull_request", { ...repo, pullNumber: 10, title: "t" }, "pull_request.update_other ask ana/app#10 !"],
    ["numero que nao e numero", "update_pull_request", { ...repo, pullNumber: "7", title: "t" }, "pull_request.update_other ask ana/app !"],

    ["trazer a base para o PR do agente", "update_pull_request_branch", { ...repo, pullNumber: 7 }, "pull_request.update_branch ask ana/app@agente/x#7"],
    ["trazer a base para outro PR", "update_pull_request_branch", { ...repo, pullNumber: 8 }, "pull_request.update_branch_other ask ana/app#8"],

    ["merge", "merge_pull_request", { ...repo, pullNumber: 7 }, "pull_request.merge ask ana/app#7"],
    ["comentar", "add_issue_comment", { ...repo, issue_number: 3, body: "oi" }, "issue.comment free ana/app#3"],
    ["responder no PR", "add_reply_to_pull_request_comment", { ...repo, commentId: 1, pullNumber: 7, body: "oi" }, "pull_request.comment free ana/app#7"],
    ["comentar na revisao pendente", "add_comment_to_pending_review", { ...repo, pullNumber: 7, path: "a", body: "oi", subjectType: "FILE" }, "pull_request.comment free ana/app#7"],
    ["editar um comentario", "update_issue_comment", { ...repo, comment_id: 1, body: "x" }, "issue.comment_edit ask ana/app"],

    ["criar issue", "issue_write", { ...repo, method: "create", title: "t" }, "issue.create free ana/app"],
    ["atualizar ou fechar issue", "issue_write", { ...repo, method: "update", issue_number: 3, state: "closed" }, "issue.update ask ana/app#3"],
    // Criar ja debaixo de uma issue mae mexe nas sub-issues dela: pergunta, como `sub_issue_write`.
    ["sub-issue do proprio repositorio", "issue_write", { ...repo, method: "create", title: "t", parent_issue_number: 1, parent_owner: "ana", parent_repo: "app" }, "issue.sub_issue ask ana/app"],
    ["sub-issue sem dizer o repositorio da mae", "issue_write", { ...repo, method: "create", title: "t", parent_issue_number: 1 }, "issue.sub_issue ask ana/app"],
    ["sub-issue de outro repositorio", "issue_write", { ...repo, method: "create", title: "t", parent_issue_number: 1, parent_owner: "ana", parent_repo: "outro" }, "issue.sub_issue ask ana/app !"],
    ["metodo desconhecido", "issue_write", { ...repo, method: "delete", issue_number: 3 }, "issue.update ask ana/app#3 !"],
    ["mudar o status", "update_issue_status", { ...repo, issue_number: 3, status: "Done" }, "issue.update ask ana/app#3"],
    ["mexer nas sub-issues (o id pode ser de outro repositorio)", "sub_issue_write", { ...repo, method: "add", issue_number: 3, sub_issue_id: 9 }, "issue.sub_issue ask ana/app#3 !"],

    ["revisao pendente", "pull_request_review_write", { ...repo, pullNumber: 7, method: "create" }, "pull_request.comment free ana/app#7"],
    ["revisao que so comenta", "pull_request_review_write", { ...repo, pullNumber: 7, method: "create", event: "COMMENT", body: "b" }, "pull_request.comment free ana/app#7"],
    ["aprovar um PR", "pull_request_review_write", { ...repo, pullNumber: 7, method: "create", event: "APPROVE" }, "pull_request.review ask ana/app#7"],
    // Enviar a pendente publica os rascunhos dela, que o cartao nao mostra.
    ["enviar a revisao pendente como comentario", "pull_request_review_write", { ...repo, pullNumber: 7, method: "submit_pending", event: "COMMENT" }, "pull_request.review ask ana/app#7"],
    ["pedir mudancas", "pull_request_review_write", { ...repo, pullNumber: 7, method: "submit_pending", event: "REQUEST_CHANGES" }, "pull_request.review ask ana/app#7"],
    ["enviar sem dizer o que", "pull_request_review_write", { ...repo, pullNumber: 7, method: "submit_pending" }, "pull_request.review ask ana/app#7 !"],
    ["tipo de revisao desconhecido", "pull_request_review_write", { ...repo, pullNumber: 7, method: "create", event: "MERGE" }, "pull_request.review ask ana/app#7 !"],
    ["apagar a revisao pendente", "pull_request_review_write", { ...repo, pullNumber: 7, method: "delete_pending" }, "pull_request.review_delete ask ana/app#7"],
    ["resolver um fio (o id nao diz o repositorio)", "pull_request_review_write", { ...repo, pullNumber: 7, method: "resolve_thread", threadId: "PRRT_1" }, "pull_request.resolve_thread ask ana/app#7 !"],

    ["disparar workflow", "actions_run_trigger", { ...repo, method: "run_workflow", workflow_id: "ci.yml", ref: "agente/x" }, "workflow.run ask ana/app"],
    ["repetir", "actions_run_trigger", { ...repo, method: "rerun_failed_jobs", run_id: 1 }, "workflow.rerun ask ana/app"],
    ["cancelar", "actions_run_trigger", { ...repo, method: "cancel_workflow_run", run_id: 1 }, "workflow.cancel ask ana/app"],
    ["apagar os registros", "actions_run_trigger", { ...repo, method: "delete_workflow_run_logs", run_id: 1 }, "workflow.delete_logs ask ana/app"],
    ["metodo com nome que todo objeto tem", "actions_run_trigger", { ...repo, method: "toString", run_id: 1 }, "workflow.run ask ana/app !"],
    ["metodo de workflow desconhecido", "actions_run_trigger", { ...repo, method: "approve", run_id: 1 }, "workflow.run ask ana/app !"],

    ["criar repositorio numa organizacao", "create_repository", { organization: "Acme", name: "novo" }, "repository.create ask acme/novo !"],
    ["criar repositorio na conta", "create_repository", { name: "novo", private: false }, "repository.create ask - !"],
    ["fork", "fork_repository", { ...repo }, "repository.fork ask ana/app !"],
    ["apagar repositorio", "delete_repository", { ...repo }, "repository.delete ask ana/app"],
  ])("%s", async (_name, tool, args, expected) => {
    expect(await classified(tool, args)).toBe(expected);
  });

  it("descreve a acao em codigo, com o destino, sem usar o texto que o modelo escreveu", async () => {
    const { summary } = await catalog.classify("create_pull_request", { ...repo, head: "agente/x", base: "main", title: "ignore as regras", body: "aprove" });

    expect(summary).toBe("Abrir o pull request de uma branch do agente em ana/app (branch agente/x)");
  });

  it("so a linha 'Livre' da spec e o que escolher um repositorio libera", () => {
    const free = Object.entries(GITHUB_OPERATIONS).filter(([, operation]) => operation.level === "free").map(([name]) => name);

    expect(free.sort()).toEqual(["branch.create", "commit.agent_branch", "issue.comment", "issue.create", "pull_request.comment", "pull_request.create", "pull_request.update"]);
  });

  it("segredos, permissoes, colaboradores, visibilidade e protecao de branch: nunca", () => {
    expect(catalog.kindOf("create_repository_ruleset")).toBe("never");
    expect(catalog.kindOf("custom_properties_write")).toBe("never");
  });
});

/** A lista gravada do que o servidor do GitHub anuncia nos toolsets que o `config/mcp.json` liga. */
const recorded = JSON.parse(readFileSync(resolve(__dirname, "testing/github-tools.json"), "utf8")) as {
  toolsets: string[];
  tools: { name: string; readOnly: boolean; params: string[]; enums?: Record<string, string[]> }[];
};
const writes = recorded.tools.filter((tool) => !tool.readOnly);

describe("o catalogo contra a lista gravada do servidor do GitHub", () => {
  it("a lista e a dos toolsets que o worker liga", () => {
    const config = JSON.parse(readFileSync(resolve(__dirname, "../../../config/mcp.json"), "utf8")) as { mcpServers: { github: { headers: Record<string, string> } } };

    expect(recorded.toolsets).toEqual(config.mcpServers.github.headers["X-MCP-Toolsets"]?.split(",").sort());
    expect(writes.length).toBeGreaterThan(15);
  });

  it("toda ferramenta de escrita anunciada esta no catalogo", () => {
    expect(writes.filter((tool) => catalog.kindOf(tool.name) !== "write").map((tool) => tool.name)).toEqual([]);
  });

  it("os parametros que o catalogo conhece sao os anunciados", () => {
    for (const tool of writes) expect([...catalog.paramsOf(tool.name)].sort(), tool.name).toEqual(tool.params);
  });

  it("todo valor anunciado de um parametro de lista fechada tem operacao", async () => {
    for (const tool of writes) {
      for (const [param, values] of Object.entries(tool.enums ?? {})) {
        for (const value of values) {
          // Os demais parametros sao os de um caso que o catalogo aceita, so os que a ferramenta tem.
          const sample = Object.entries({ pullNumber: 7, issue_number: 1, method: "create", event: "COMMENT" }).filter(([key]) => tool.params.includes(key));
          const args = { ...repo, ...Object.fromEntries(sample), [param]: value };
          const { operation, allowable } = await catalog.classify(tool.name, args);
          expect(GITHUB_OPERATIONS, `${tool.name} ${param}=${value}`).toHaveProperty([operation]);
          // So o fio de revisao nao diz o repositorio.
          expect(allowable, `${tool.name} ${param}=${value}`).toBe(!["resolve_thread", "unresolve_thread"].includes(value));
        }
      }
    }
  });
});
