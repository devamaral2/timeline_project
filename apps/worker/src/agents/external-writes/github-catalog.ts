import { GITHUB_OPERATIONS, githubRepository } from "@repo/contracts/external-writes";
import type { ExternalWriteTarget } from "@repo/domain";
import { type ClassifiedCall, describeAction, type OperationInfo, type PinnedCall, type PinnedState, type ServiceCatalog } from "./catalog";

/**
 * O catalogo do GitHub (spec #569): para cada ferramenta de escrita do MCP dele, a operacao e o destino tirado dos parametros.
 * As operacoes, com o padrao e o nome de cada uma, sao de `@repo/contracts/external-writes`: a API tambem as le.
 */
export { GITHUB_OPERATIONS };

export type GithubOperation = keyof typeof GITHUB_OPERATIONS;

/** As branches que o agente cria e em que trabalha. */
export const AGENT_BRANCH_PREFIX = "agente/";

/** O que so o GitHub sabe. `undefined`: nao deu para saber, e a chamada pergunta. */
export interface GithubFacts {
  defaultBranch(repository: string): Promise<string | undefined>;
  /** O head do PR (repositorio, branch e commit) e a branch de destino (`base`). */
  pullRequestHead(repository: string, number: number): Promise<{ repository: string; branch: string; sha?: string; base?: string } | undefined>;
  /** O commit da revisao que a pessoa dona da chave deixou pendente no PR. */
  pendingReviewCommit(repository: string, number: number): Promise<string | undefined>;
  /** O commit de uma branch ou tag; `null` quando a referencia nao existe. */
  refCommit(repository: string, ref: `heads/${string}` | `tags/${string}`): Promise<string | null | undefined>;
}

/** Sem como consultar o GitHub, o que depende dele pergunta. */
export const UNKNOWN_GITHUB: GithubFacts = {
  defaultBranch: async () => undefined,
  pullRequestHead: async () => undefined,
  pendingReviewCommit: async () => undefined,
  refCommit: async () => undefined,
};

type Args = Readonly<Record<string, unknown>>;

interface Found {
  operation: GithubOperation;
  destination: ExternalWriteTarget | undefined;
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

/**
 * O caminho de `create_or_update_file`: o servidor do GitHub o poe na URL sem escapar, entao o GitHub le `%2e` como ponto e
 * corta no `?` e no `#`. Com um deles (ou um caractere de controle) o que se escreve pode nao ser o que se le aqui: pergunta, e
 * `.github/` e procurada no caminho como o GitHub o leria.
 */
function urlPathOf(value: unknown): { workflows: boolean; clear: boolean } {
  if (typeof value !== "string" || !/[%?#\p{Cc}]/u.test(value)) return pathOf(value);
  const read = value.replace(/[?#].*$/s, "").replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  return { workflows: pathOf(read).workflows, clear: false };
}

/** A branch e a principal, do agente ou outra; sem como saber a principal, o nome decide a operacao e a duvida fica. */
async function branchKind(facts: GithubFacts, repository: string | undefined, branch: string | undefined): Promise<{ kind: "default" | "agent" | "other"; certain: boolean }> {
  if (!repository || !branch) return { kind: "other", certain: false };
  const principal = await facts.defaultBranch(repository);
  if (principal === branch) return { kind: "default", certain: true };
  return { kind: isAgentBranch(branch) ? "agent" : "other", certain: principal !== undefined };
}

const destinationOf = (target: string | undefined, more: Omit<ExternalWriteTarget, "target"> = {}): ExternalWriteTarget | undefined =>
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
    // Enviar a pendente publica os rascunhos dela, que o cartao nao mostra: pergunta mesmo como comentario.
    const comment = args.method === "create" && args.event === undefined;
    if (comment || (args.event === "COMMENT" && args.method !== "submit_pending")) return found("pull_request.comment", known);
    return found("pull_request.review", known && (args.event === "APPROVE" || args.event === "REQUEST_CHANGES" || args.event === "COMMENT"));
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
    // Criar ja debaixo de uma issue mae mexe nas sub-issues dela, como `sub_issue_write`.
    const creating = args.parent_issue_number === undefined ? "issue.create" : "issue.sub_issue";
    return {
      operation: args.method === "create" ? creating : "issue.update",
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
  create_or_update_file: commit(["allow_symlink_write", "branch", "content", "message", "owner", "path", "repo", "sha"], (args) => urlPathOf(args.path), COMMIT),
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
  expectedHeadSha: "Commit do pull request", commitID: "Commit do pull request", workflow_id: "Workflow", run_id: "Execução do workflow", inputs: "Entradas",
};

/**
 * Segredos, permissoes, colaboradores, visibilidade e protecao de branch: o agente nao tem a ferramenta. Os toolsets que o
 * `config/mcp.json` liga nao anunciam nenhuma; estas sao as do servidor que entrariam se alguem ligasse o toolset.
 */
const NEVER: ReadonlySet<string> = new Set(["create_repository_ruleset", "custom_properties_write"]);

const commitOf = (value: unknown): string | undefined => (typeof value === "string" && COMMIT_SHA.test(value) ? value.toLowerCase() : undefined);
const short = (sha: string | undefined) => String(sha).slice(0, 7);

/** O que as aprovacoes prendem: o merge, a aprovacao de uma revisao e o disparo de um workflow numa branch ou tag. */
const needsPin = (tool: string, args: Readonly<Record<string, unknown>>): boolean =>
  tool === "merge_pull_request" ||
  (tool === "pull_request_review_write" && args.event === "APPROVE") ||
  (tool === "actions_run_trigger" && args.method === "run_workflow");

/** O cartao nao tem o que a revisao pendente ja juntou, e enviar publica tudo. */
const DRAFTS_WARNING = { label: "Aviso", value: "Enviar a revisão pendente publica também os comentários em rascunho dela, que este cartão não mostra." };

const UNKNOWN_COMMIT = "não consegui saber o commit atual do pull request, e sem ele a pessoa não tem como aprovar o que vai ver";

/**
 * O estado que a pessoa ve no cartao e que tem de ser o mesmo na hora de executar (spec #569, ADR 0095).
 */
function pinsOf(facts: GithubFacts) {
  async function pullRequestOf(args: Readonly<Record<string, unknown>>) {
    const repository = githubRepository(args.owner, args.repo);
    const number = numberOf(args.pullNumber);
    if (!repository || !number) return undefined;
    const found = await facts.pullRequestHead(repository, number);
    const head = commitOf(found?.sha);
    return head ? { repository, number, head, base: found?.base } : undefined;
  }

  /** A referencia do workflow por extenso e o commit dela; nada se ela nao existe, se nao deu para saber ou se ha duas. */
  async function refOf(args: Readonly<Record<string, unknown>>): Promise<{ ref: string; sha: string } | undefined> {
    const repository = githubRepository(args.owner, args.repo);
    const [, space, name] = /^(?:refs\/(heads|tags)\/)?(.*)$/s.exec(typeof args.ref === "string" ? args.ref : "") ?? [];
    if (!repository || !branchOf(name)) return undefined;
    const spaces = space ? [space as "heads" | "tags"] : (["heads", "tags"] as const);
    const found = await Promise.all(
      spaces.map(async (each) => ({ ref: `${each}/${name}`, sha: await facts.refCommit(repository, `${each}/${name}`) })),
    );
    if (found.some((each) => each.sha === undefined)) return undefined;
    const [only, ...others] = found.filter((each) => each.sha !== null);
    const sha = commitOf(only?.sha);
    return only && others.length === 0 && sha ? { ref: only.ref, sha } : undefined;
  }

  async function pinMerge(args: Readonly<Record<string, unknown>>): Promise<PinnedCall | { reason: string }> {
    const seen = await pullRequestOf(args);
    if (!seen?.base) return { reason: UNKNOWN_COMMIT };
    if (commitOf(args.expectedHeadSha) && commitOf(args.expectedHeadSha) !== seen.head) {
      return { reason: "o pull request mudou e o commit informado não é mais o último; leia o pull request de novo antes de pedir o merge" };
    }
    // `expectedHeadSha` faz o proprio GitHub recusar o merge se o commit mudar no caminho.
    return {
      args: { ...args, expectedHeadSha: seen.head },
      pinned: { head: seen.head, base: seen.base },
      fields: [{ label: "Branch de destino (base)", value: seen.base }],
    };
  }

  async function pinReview(args: Readonly<Record<string, unknown>>): Promise<PinnedCall | { reason: string }> {
    const submitting = args.method === "submit_pending";
    const warnings = submitting ? [DRAFTS_WARNING] : [];
    if (args.event !== "APPROVE") return { args, fields: warnings };
    const seen = await pullRequestOf(args);
    if (!seen) return { reason: UNKNOWN_COMMIT };
    if (submitting) {
      // A aprovacao fica no commit em que a revisao pendente nasceu, e o servidor ignora `commitID` aqui.
      if (commitOf(await facts.pendingReviewCommit(seen.repository, seen.number)) !== seen.head) {
        return { reason: "não consegui confirmar que a revisão pendente é do último commit do pull request; apague-a e revise o commit atual antes de pedir a aprovação" };
      }
      const { commitID: _ignored, ...sent } = args;
      return { args: sent, pinned: { head: seen.head }, fields: [{ label: "Commit do pull request", value: seen.head }, ...warnings] };
    }
    if (args.commitID !== undefined && commitOf(args.commitID) !== seen.head) {
      return { reason: "o pull request mudou e o commit informado não é o último; leia o pull request de novo antes de pedir a aprovação" };
    }
    return { args: { ...args, commitID: seen.head }, pinned: { head: seen.head } };
  }

  async function pinRun(args: Readonly<Record<string, unknown>>): Promise<PinnedCall | { reason: string }> {
    const seen = await refOf(args);
    if (!seen) {
      return { reason: "não consegui saber o commit da referência do workflow: ela precisa ser o nome de uma branch ou de uma tag que exista, e de uma só delas" };
    }
    return { args, pinned: seen, fields: [{ label: "Commit que vai rodar", value: seen.sha }] };
  }

  async function changedPullRequest(args: Readonly<Record<string, unknown>>, pinned: PinnedState, again: string): Promise<string | undefined> {
    const now = await pullRequestOf(args);
    if (!now || (pinned.base !== undefined && !now.base)) return "Não consegui conferir o commit atual do pull request.";
    const changes = [
      ...(now.head !== pinned.head ? [`o commit que você viu (${short(pinned.head)}) não é mais o último (${short(now.head)})`] : []),
      ...(pinned.base !== undefined && now.base !== pinned.base ? [`a branch de destino era \`${pinned.base}\` e agora é \`${now.base}\``] : []),
    ];
    if (changes.length === 0 && args.method === "submit_pending" && commitOf(await facts.pendingReviewCommit(now.repository, now.number)) !== pinned.head) {
      changes.push("a revisão pendente já não é a mesma");
    }
    return changes.length === 0 ? undefined : `O pull request mudou desde o pedido: ${changes.join("; ")}. ${again}`;
  }

  return {
    async pin(tool: string, args: Readonly<Record<string, unknown>>): Promise<PinnedCall | { reason: string }> {
      if (tool === "merge_pull_request") return pinMerge(args);
      if (tool === "pull_request_review_write") return pinReview(args);
      return needsPin(tool, args) ? pinRun(args) : { args };
    },
    async changed(tool: string, args: Readonly<Record<string, unknown>>, pinned: PinnedState | undefined): Promise<string | undefined> {
      if (!needsPin(tool, args)) return undefined;
      if (!pinned) return "Não consegui conferir o que você viu: o pedido não guardou o commit. Peça de novo.";
      if (tool === "actions_run_trigger") {
        const now = await refOf(args);
        if (!now) return "Não consegui conferir o commit atual da referência do workflow.";
        if (now.ref === pinned.ref && now.sha === pinned.sha) return undefined;
        return `A referência do workflow mudou desde o pedido: o commit que você viu (${short(pinned.sha)}) não é mais o dela (${short(now.sha)}). Peça de novo.`;
      }
      return changedPullRequest(args, pinned, tool === "merge_pull_request" ? "Peça o merge de novo." : "Peça a aprovação de novo.");
    },
  };
}

export function createGithubCatalog(facts: GithubFacts = UNKNOWN_GITHUB): ServiceCatalog & { paramsOf(tool: string): readonly string[] } {
  return {
    ...pinsOf(facts),
    kindOf: (tool) => (NEVER.has(tool) ? "never" : Object.hasOwn(WRITES, tool) ? "write" : undefined),
    paramsOf: (tool) => WRITES[tool]?.params ?? [],
    fieldLabel: (param) => (Object.hasOwn(FIELD_LABELS, param) ? FIELD_LABELS[param] : undefined),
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
