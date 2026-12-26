import { githubRepository } from "@repo/contracts/external-writes";
import { type ClassifiedCall, describeAction, type OperationInfo, type ServiceCatalog } from "./catalog";
import type { ExternalDestination } from "./rule";

/**
 * O catalogo do GitHub (spec #569): para cada ferramenta de escrita do MCP dele, a operacao, o destino tirado dos parametros e o
 * padrao. A permissao da pessoa e (operacao, `dono/repositorio`): por isso o que a branch ou o caminho mudam entra no nome da
 * operacao, e liberar o commit numa branch comum nao libera o da principal.
 */
export const GITHUB_OPERATIONS = {
  "branch.create": { level: "free", label: "Criar uma branch do agente" },
  "branch.create_other": { level: "ask", label: "Criar uma branch que não é do agente" },
  "commit.agent_branch": { level: "free", label: "Fazer commit numa branch do agente" },
  "commit.default_branch": { level: "ask", label: "Fazer commit na branch principal" },
  "commit.other_branch": { level: "ask", label: "Fazer commit numa branch que não é do agente" },
  // Um workflow novo roda com os segredos do repositorio: nem na branch do agente, nem com "sempre permitir".
  "commit.workflows": { level: "ask", allowable: false, label: "Alterar a pasta .github/" },
  "file.delete_agent_branch": { level: "ask", label: "Apagar um arquivo numa branch do agente" },
  "file.delete_default_branch": { level: "ask", label: "Apagar um arquivo na branch principal" },
  "file.delete_other_branch": { level: "ask", label: "Apagar um arquivo numa branch que não é do agente" },
  "pull_request.create": { level: "free", label: "Abrir o pull request de uma branch do agente" },
  "pull_request.create_other": { level: "ask", label: "Abrir um pull request de uma branch que não é do agente" },
  "pull_request.update": { level: "free", label: "Atualizar o pull request de uma branch do agente" },
  "pull_request.update_other": { level: "ask", label: "Atualizar um pull request que não é do agente" },
  "pull_request.update_branch": { level: "ask", label: "Trazer a base para o pull request do agente" },
  "pull_request.update_branch_other": { level: "ask", label: "Trazer a base para um pull request que não é do agente" },
  "pull_request.merge": { level: "ask", label: "Fazer o merge de um pull request" },
  "pull_request.comment": { level: "free", label: "Comentar um pull request" },
  "pull_request.review": { level: "ask", label: "Aprovar um pull request ou pedir mudanças" },
  "pull_request.review_delete": { level: "ask", label: "Apagar uma revisão pendente" },
  "pull_request.resolve_thread": { level: "ask", label: "Resolver ou reabrir uma discussão de revisão" },
  "issue.create": { level: "free", label: "Criar uma issue" },
  "issue.comment": { level: "free", label: "Comentar uma issue ou um pull request" },
  "issue.comment_edit": { level: "ask", label: "Editar um comentário" },
  "issue.update": { level: "ask", label: "Alterar uma issue" },
  "issue.sub_issue": { level: "ask", label: "Alterar as sub-issues de uma issue" },
  "workflow.run": { level: "ask", label: "Disparar um workflow" },
  "workflow.rerun": { level: "ask", label: "Repetir um workflow" },
  "workflow.cancel": { level: "ask", label: "Cancelar um workflow" },
  "workflow.delete_logs": { level: "ask", label: "Apagar os registros de um workflow" },
  "repository.create": { level: "ask", label: "Criar um repositório" },
  "repository.fork": { level: "ask", label: "Fazer um fork" },
  "repository.delete": { level: "ask", label: "Apagar um repositório" },
} satisfies Record<string, OperationInfo>;

export type GithubOperation = keyof typeof GITHUB_OPERATIONS;

/** As branches que o agente cria e em que trabalha. */
export const AGENT_BRANCH_PREFIX = "agente/";

/** O que so o GitHub sabe. `undefined`: nao deu para saber, e a chamada pergunta. */
export interface GithubFacts {
  defaultBranch(repository: string): Promise<string | undefined>;
  pullRequestHead(repository: string, number: number): Promise<{ repository: string; branch: string; sha?: string } | undefined>;
}

/** Sem como consultar o GitHub, o que depende dele pergunta. */
export const UNKNOWN_GITHUB: GithubFacts = { defaultBranch: async () => undefined, pullRequestHead: async () => undefined };

type Args = Readonly<Record<string, unknown>>;

interface Found {
  operation: GithubOperation;
  destination: ExternalDestination | undefined;
  /** `false`: algo na chamada nao deu para entender, e permissao nenhuma a libera. */
  certain: boolean;
}

/** Um nome de branch sem nada que o GitHub ou o caminho do pedido pudessem ler como outro. */
const BRANCH = /^[\p{L}\p{N}_-][\p{L}\p{N}._/-]*$/u;

// `refs/heads/main` poderia ser a principal escrita de outro jeito: a referencia por extenso nao se compara com o nome dela.
const branchOf = (value: unknown): string | undefined =>
  typeof value === "string" && BRANCH.test(value) && !/^(refs|heads)\//.test(value) && !value.includes("..") && !value.includes("//") && !value.includes("/.") && !/(\/|\.|\.lock)$/.test(value)
    ? value
    : undefined;

const numberOf = (value: unknown): number | undefined => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined);

const isAgentBranch = (branch: string) => branch.startsWith(AGENT_BRANCH_PREFIX);

/** Se o caminho cai em `.github/`, e se e um caminho que se le sem duvida. */
function pathOf(value: unknown): { workflows: boolean; clear: boolean } {
  if (typeof value !== "string") return { workflows: false, clear: false };
  const segments = value.split(/[\\/]/);
  const first = segments.find((segment) => segment !== "" && segment !== ".");
  return {
    workflows: first?.toLowerCase() === ".github",
    clear: !value.includes("\\") && segments.every((segment) => segment !== "" && segment !== "." && segment !== ".."),
  };
}

/** A branch e a principal, do agente ou outra; sem como saber a principal, o nome decide a operacao e a duvida fica. */
async function branchKind(facts: GithubFacts, repository: string | undefined, branch: string | undefined): Promise<{ kind: "default" | "agent" | "other"; certain: boolean }> {
  if (!repository || !branch) return { kind: "other", certain: false };
  const principal = await facts.defaultBranch(repository);
  if (principal === branch) return { kind: "default", certain: true };
  return { kind: isAgentBranch(branch) ? "agent" : "other", certain: principal !== undefined };
}

const destinationOf = (target: string | undefined, more: Omit<ExternalDestination, "target"> = {}): ExternalDestination | undefined =>
  target
    ? { target, ...(more.branch !== undefined ? { branch: more.branch } : {}), ...(more.number !== undefined ? { number: more.number } : {}) }
    : undefined;

interface Entry {
  /** Os parametros que o servidor anuncia: qualquer outro torna a chamada incerta. */
  params: readonly string[];
  classify(args: Args, repository: string | undefined, facts: GithubFacts): Promise<Found> | Found;
}

/** A ferramenta cuja operacao nao depende de mais nada alem do repositorio e, as vezes, de um numero. */
function plain(params: readonly string[], operation: GithubOperation, numberParam?: string, certain = true): Entry {
  return {
    params,
    classify: (args, repository) => {
      const number = numberParam ? numberOf(args[numberParam]) : undefined;
      return { operation, destination: destinationOf(repository, { number }), certain };
    },
  };
}

/** A ferramenta cujo `method` escolhe a operacao; um valor fora da lista pergunta. */
function byMethod(params: readonly string[], methods: Readonly<Record<string, GithubOperation>>, fallback: GithubOperation, numberParam?: string): Entry {
  return {
    params,
    classify: (args, repository) => {
      const operation = typeof args.method === "string" && Object.hasOwn(methods, args.method) ? methods[args.method] : undefined;
      const number = numberParam ? numberOf(args[numberParam]) : undefined;
      return { operation: operation ?? fallback, destination: destinationOf(repository, { number }), certain: operation !== undefined };
    },
  };
}

const FILE_KEYS = new Set(["path", "content"]);

/** Os caminhos de `push_files`; a lista que nao e a anunciada torna a chamada incerta. */
function pushedPaths(files: unknown): { workflows: boolean; clear: boolean } {
  if (!Array.isArray(files) || files.length === 0) return { workflows: false, clear: false };
  const paths = files.map((file: unknown) => {
    if (typeof file !== "object" || file === null || Object.keys(file).some((key) => !FILE_KEYS.has(key))) {
      return { workflows: pathOf((file as { path?: unknown } | null)?.path).workflows, clear: false };
    }
    return pathOf((file as { path?: unknown }).path);
  });
  return { workflows: paths.some((path) => path.workflows), clear: paths.every((path) => path.clear) };
}

/** Uma escrita de arquivos numa branch: `.github/` e sempre `commit.workflows`; o resto depende de que branch e. */
function commit(params: readonly string[], paths: (args: Args) => { workflows: boolean; clear: boolean }, operations: Record<"default" | "agent" | "other", GithubOperation>): Entry {
  return {
    params,
    classify: async (args, repository, facts) => {
      const branch = branchOf(args.branch);
      const { kind, certain } = await branchKind(facts, repository, branch);
      const { workflows, clear } = paths(args);
      return {
        operation: workflows ? "commit.workflows" : operations[kind],
        destination: destinationOf(repository, { branch }),
        // Atraves de um link simbolico o arquivo escrito e outro.
        certain: certain && clear && (args.allow_symlink_write === undefined || args.allow_symlink_write === false),
      };
    },
  };
}

const COMMIT = { default: "commit.default_branch", agent: "commit.agent_branch", other: "commit.other_branch" } as const;
const DELETE = { default: "file.delete_default_branch", agent: "file.delete_agent_branch", other: "file.delete_other_branch" } as const;

/** A operacao de um PR que ja existe depende do head dele: branch do agente, no proprio repositorio (um fork tambem tem `agente/x`). */
function onPullRequest(params: readonly string[], own: GithubOperation, other: GithubOperation): Entry {
  return {
    params,
    classify: async (args, repository, facts) => {
      const number = numberOf(args.pullNumber);
      const head = repository && number ? await facts.pullRequestHead(repository, number) : undefined;
      const local = head?.repository.toLowerCase() === repository ? branchOf(head?.branch) : undefined;
      // O nome do head e texto de quem abriu o PR, e o destino vai na mensagem ao modelo: so a branch do agente entra nele.
      const branch = local && isAgentBranch(local) ? local : undefined;
      return { operation: branch ? own : other, destination: destinationOf(repository, { branch, number }), certain: head !== undefined };
    },
  };
}

const createPullRequest: Entry = {
  params: ["base", "body", "draft", "head", "maintainer_can_modify", "owner", "repo", "reviewers", "title"],
  classify: (args, repository) => {
    // `dono:branch` aponta o repositorio de um fork; o proprio dono e a mesma coisa que so a branch.
    const head = typeof args.head === "string" ? args.head : "";
    const parts = head.split(":");
    const [first = "", second] = parts;
    const own = parts.length === 1 || (parts.length === 2 && repository !== undefined && first.toLowerCase() === repository.split("/")[0]);
    const branch = own ? branchOf(second ?? first) : undefined;
    return {
      operation: branch && isAgentBranch(branch) ? "pull_request.create" : "pull_request.create_other",
      destination: destinationOf(repository, { branch }),
      certain: branch !== undefined,
    };
  },
};

const reviewWrite: Entry = {
  params: ["body", "commitID", "event", "method", "owner", "pullNumber", "repo", "resolutionReason", "threadId"],
  classify: (args, repository) => {
    const destination = destinationOf(repository, { number: numberOf(args.pullNumber) });
    const found = (operation: GithubOperation, certain = true): Found => ({ operation, destination, certain });
    if (args.method === "delete_pending") return found("pull_request.review_delete");
    // O `threadId` e um id global: o `owner` e o `repo` da chamada nao dizem onde o fio esta.
    if (args.method === "resolve_thread" || args.method === "unresolve_thread") return found("pull_request.resolve_thread", false);
    const known = args.method === "create" || args.method === "submit_pending";
    if (args.event === "COMMENT" || (args.method === "create" && args.event === undefined)) return found("pull_request.comment", known);
    return found("pull_request.review", known && (args.event === "APPROVE" || args.event === "REQUEST_CHANGES"));
  },
};

const ISSUE_WRITE_PARAMS = [
  "assignees", "body", "duplicate_of", "issue_fields", "issue_number", "labels", "method", "milestone", "owner",
  "parent_issue_number", "parent_owner", "parent_repo", "repo", "state", "state_reason", "status", "title", "type",
];

const issueWrite: Entry = {
  params: ISSUE_WRITE_PARAMS,
  classify: (args, repository) => {
    const destination = destinationOf(repository, { number: numberOf(args.issue_number) });
    // A issue mae pode ser de outro repositorio: a chamada tambem escreve la.
    const elsewhere =
      (args.parent_owner !== undefined || args.parent_repo !== undefined) && githubRepository(args.parent_owner, args.parent_repo) !== repository;
    return {
      operation: args.method === "create" ? "issue.create" : "issue.update",
      destination,
      certain: (args.method === "create" || args.method === "update") && !elsewhere,
    };
  },
};

const createRepository: Entry = {
  params: ["autoInit", "description", "name", "organization", "private"],
  // Sem `organization` o dono e a conta da chave, que a chamada nao diz. E um repositorio novo nao se libera de antemao.
  classify: (args) => ({ operation: "repository.create", destination: destinationOf(githubRepository(args.organization, args.name)), certain: false }),
};

const WRITES: Readonly<Record<string, Entry>> = {
  actions_run_trigger: byMethod(
    ["inputs", "method", "owner", "ref", "repo", "run_id", "workflow_id"],
    { run_workflow: "workflow.run", rerun_workflow_run: "workflow.rerun", rerun_failed_jobs: "workflow.rerun", cancel_workflow_run: "workflow.cancel", delete_workflow_run_logs: "workflow.delete_logs" },
    "workflow.run",
  ),
  add_comment_to_pending_review: plain(["body", "line", "owner", "path", "pullNumber", "repo", "side", "startLine", "startSide", "subjectType"], "pull_request.comment", "pullNumber"),
  add_issue_comment: plain(["body", "comment_id", "issue_number", "owner", "reaction", "repo"], "issue.comment", "issue_number"),
  add_reply_to_pull_request_comment: plain(["body", "commentId", "owner", "pullNumber", "reaction", "repo"], "pull_request.comment", "pullNumber"),
  create_branch: {
    params: ["branch", "from_branch", "owner", "repo"],
    classify: (args, repository) => {
      const branch = branchOf(args.branch);
      return { operation: branch && isAgentBranch(branch) ? "branch.create" : "branch.create_other", destination: destinationOf(repository, { branch }), certain: branch !== undefined };
    },
  },
  create_or_update_file: commit(["allow_symlink_write", "branch", "content", "message", "owner", "path", "repo", "sha"], (args) => pathOf(args.path), COMMIT),
  create_pull_request: createPullRequest,
  create_repository: createRepository,
  delete_file: commit(["branch", "message", "owner", "path", "repo"], (args) => pathOf(args.path), DELETE),
  delete_repository: plain(["owner", "repo"], "repository.delete"),
  fork_repository: plain(["organization", "owner", "repo"], "repository.fork", undefined, false),
  issue_write: issueWrite,
  merge_pull_request: plain(["commit_message", "commit_title", "expectedHeadSha", "merge_method", "owner", "pullNumber", "repo"], "pull_request.merge", "pullNumber"),
  pull_request_review_write: reviewWrite,
  push_files: commit(["branch", "files", "message", "owner", "repo"], (args) => pushedPaths(args.files), COMMIT),
  // O `sub_issue_id` e um id global: pode ser de outro repositorio.
  sub_issue_write: plain(["after_id", "before_id", "issue_number", "method", "owner", "replace_parent", "repo", "sub_issue_id"], "issue.sub_issue", "issue_number", false),
  update_issue_comment: plain(["body", "comment_id", "owner", "repo"], "issue.comment_edit"),
  update_issue_status: plain(["duplicate_of", "issue_number", "owner", "repo", "status"], "issue.update", "issue_number"),
  update_pull_request: onPullRequest(
    ["base", "body", "draft", "maintainer_can_modify", "owner", "pullNumber", "repo", "reviewers", "state", "title"],
    "pull_request.update",
    "pull_request.update_other",
  ),
  update_pull_request_branch: onPullRequest(["expectedHeadSha", "owner", "pullNumber", "repo"], "pull_request.update_branch", "pull_request.update_branch_other"),
};

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** O nome de cada parametro no cartao do pedido; um que falte aparece com o proprio nome. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  owner: "Dono", repo: "Repositório", organization: "Organização", name: "Nome", description: "Descrição", private: "Privado",
  branch: "Branch", from_branch: "A partir da branch", head: "Branch de origem", base: "Branch de destino", ref: "Referência",
  path: "Arquivo", content: "Conteúdo", files: "Arquivos", message: "Mensagem do commit", sha: "Versão do arquivo substituída",
  title: "Título", body: "Texto", comment_id: "Comentário", commentId: "Comentário", reaction: "Reação",
  pullNumber: "Número do pull request", issue_number: "Número da issue", draft: "Rascunho", state: "Estado", labels: "Rótulos",
  assignees: "Responsáveis", reviewers: "Revisores", milestone: "Marco", method: "Ação pedida", event: "Tipo da revisão",
  commit_title: "Título do commit do merge", commit_message: "Mensagem do commit do merge", merge_method: "Modo do merge",
  expectedHeadSha: "Commit do pull request", workflow_id: "Workflow", run_id: "Execução do workflow", inputs: "Entradas",
};

/**
 * Segredos, permissoes, colaboradores, visibilidade e protecao de branch: o agente nao tem a ferramenta. Os toolsets que o
 * `config/mcp.json` liga nao anunciam nenhuma; estas sao as do servidor que entrariam se alguem ligasse o toolset.
 */
const NEVER: ReadonlySet<string> = new Set(["create_repository_ruleset", "custom_properties_write"]);

export function createGithubCatalog(facts: GithubFacts = UNKNOWN_GITHUB): ServiceCatalog & { paramsOf(tool: string): readonly string[] } {
  /** O ultimo commit do pull request de um merge, quando o GitHub o diz. */
  const headOf = async (args: Readonly<Record<string, unknown>>): Promise<string | undefined> => {
    const repository = githubRepository(args.owner, args.repo);
    const number = numberOf(args.pullNumber);
    const head = repository && number ? await facts.pullRequestHead(repository, number) : undefined;
    return head?.sha && COMMIT_SHA.test(head.sha) ? head.sha : undefined;
  };
  return {
    kindOf: (tool) => (NEVER.has(tool) ? "never" : Object.hasOwn(WRITES, tool) ? "write" : undefined),
    paramsOf: (tool) => WRITES[tool]?.params ?? [],
    fieldLabel: (param) => (Object.hasOwn(FIELD_LABELS, param) ? FIELD_LABELS[param] : undefined),
    // O merge aprovado vale para o commit que a pessoa viu: o worker confere antes de mandar e o GitHub recusa se ele mudar
    // no caminho (`expectedHeadSha`).
    async pin(tool, args) {
      if (tool !== "merge_pull_request") return { args };
      const head = await headOf(args);
      if (!head) return { reason: "não consegui saber o commit atual do pull request, e sem ele a pessoa não tem como aprovar o que vai ver" };
      const given = args.expectedHeadSha;
      if (typeof given === "string" && COMMIT_SHA.test(given) && given.toLowerCase() !== head.toLowerCase()) {
        return { reason: "o pull request mudou e o commit informado não é mais o último; leia o pull request de novo antes de pedir o merge" };
      }
      return { args: { ...args, expectedHeadSha: head } };
    },
    async changed(tool, args) {
      if (tool !== "merge_pull_request") return undefined;
      const seen = String(args.expectedHeadSha);
      const head = await headOf(args);
      if (!head) return "Não consegui conferir o commit atual do pull request.";
      if (head.toLowerCase() === seen.toLowerCase()) return undefined;
      return `O pull request mudou desde o pedido: o commit que você viu (${seen.slice(0, 7)}) não é mais o último (${head.slice(0, 7)}). Peça o merge de novo.`;
    },
    async classify(tool, args): Promise<ClassifiedCall> {
      const entry = WRITES[tool];
      if (!entry) throw new Error(`The tool ${tool} is not a write of the GitHub catalog`);
      const repository = githubRepository(args.owner, args.repo);
      const { operation, destination, certain } = await entry.classify(args, repository, facts);
      const info: OperationInfo = GITHUB_OPERATIONS[operation];
      const known = Object.keys(args).every((key) => entry.params.includes(key));
      return {
        operation,
        level: info.level,
        destination,
        allowable: info.allowable !== false && certain && known && destination !== undefined,
        summary: describeAction(info.label, destination),
      };
    },
  };
}
