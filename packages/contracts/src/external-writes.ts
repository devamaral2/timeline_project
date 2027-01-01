/**
 * As escritas num servico externo com a chave da pessoa (spec #569, ADR 0095): as permissoes, que a API grava, o worker le e as
 * telas mostram, e o pedido de aprovacao, como a API o entrega. Todo texto do cartao e montado pelo codigo do worker a partir
 * dos parametros, nunca escrito pelo agente. So a sessao da pessoa dona le, grava e decide. E JS de verdade, por isso tem o
 * subpath `@repo/contracts/external-writes`.
 */

import { promptInjectionRunText } from "./agent/prompt-injection";
import type { AgentRunUpdateData } from "./agent-runs/updates";

/**
 * A operacao gravada quando a pessoa escolhe um repositorio: nele vale a linha "Livre" do catalogo do servico, e so ela.
 * Nenhum catalogo tem operacao com este nome; as demais permissoes gravam a operacao do catalogo (`pull_request.merge`).
 */
export const CHOSEN_REPOSITORY_OPERATION = "chosen_repository";

/** A identidade do turno que o sistema abre depois dos pedidos da execucao `runId`: o `id` dele na API de pedidos. */
export const continuationTurnId = (runId: string): string => `external-writes:${runId}`;

/** O texto desse turno: o historico o guarda como o pedido dele, mas e do produto, e a tela nao o mostra como fala da pessoa. */
export const CONTINUATION_TEXT = "Continuação automática depois da decisão nos pedidos de aprovação.";

/**
 * Por que o pedido desta execucao nao vale mais (`undefined` de entrada: a execucao nao existe, foi apagada, e nada diz se havia
 * conversa); nada quando ele segue valendo. A falha so anula o que foi pedido numa conversa: sem ela a execucao que pediu nao e
 * tentada de novo, e anular perderia o pedido e o trabalho. A que a conferencia de conteudo barrou anula sempre: o que ela pediu
 * pode ter saido de um texto de fora. O motivo e fixo, sem nada do `error` (a ferramenta e o endereco sao de fora). A API confere
 * ao decidir e o worker antes de executar.
 */
export function voidedRequestDetail(
  run: { status: string; conversationId: string | null | undefined; error: string | null | undefined } | undefined,
): string | undefined {
  if (run === undefined) return "A execução que pediu isto foi apagada. Nada foi enviado.";
  if (run.status === "cancelled") return "A execução que pediu isto foi cancelada. Nada foi enviado.";
  if (run.status !== "failed") return undefined;
  if (promptInjectionRunText(run.error) !== undefined) {
    return "A execução que pediu isto foi barrada: um conteúdo de fora tentava dar ordens ao agente. Nada foi enviado.";
  }
  return run.conversationId ? "A execução que pediu isto falhou. Nada foi enviado." : undefined;
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** O destino no GitHub: `dono/repositorio` em minusculas (o GitHub nao distingue a caixa), ou nada. */
export function githubRepository(owner: unknown, repo: unknown): string | undefined {
  if (typeof owner !== "string" || typeof repo !== "string" || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return undefined;
  return `${owner}/${repo}`.toLowerCase();
}

/**
 * O repositorio que a pessoa escreveu ou colou: `dono/nome`, o endereco da pagina dele no GitHub ou o de clonar (https ou ssh). O
 * que vem depois do nome no endereco da pagina (`/tree/main`) se ignora; outro servico, ou o que nao e um repositorio, e nada.
 */
export function githubRepositoryFrom(text: string): string | undefined {
  const value = text.trim();
  const address = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(value)?.[1] ?? /^(?:ssh:\/\/)?git@github\.com[:/](.+)$/i.exec(value)?.[1];
  const [owner, repo, ...rest] = (address?.split(/[?#]/)[0] ?? value).split("/");
  if (address === undefined && rest.length > 0) return undefined;
  return githubRepository(owner, address === undefined ? repo : repo?.replace(/\.git$/i, ""));
}

export interface ExternalOperationInfo {
  /** O padrao: `free` e a linha que escolher um repositorio libera; `ask` so com "sempre permitir" daquela operacao. */
  level: "free" | "ask" | "never";
  /** `false`: permissao nenhuma libera, mesmo com o destino certo. */
  allowable?: false;
  /** A acao em poucas palavras, escrita pelo codigo: nunca o texto do modelo. */
  label: string;
}

/**
 * As operacoes de escrita no GitHub. A permissao da pessoa e (operacao, `dono/repositorio`): por isso o que a branch ou o
 * caminho mudam entra no nome da operacao, e liberar o commit numa branch comum nao libera o da principal.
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
  "pull_request.review": { level: "ask", label: "Aprovar, pedir mudanças ou publicar uma revisão pendente" },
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
} satisfies Record<string, ExternalOperationInfo>;

export type GithubOperation = keyof typeof GITHUB_OPERATIONS;

/** O que o catalogo do servico diz da operacao; nada quando o servico nao tem catalogo ou a operacao nao esta nele. */
export function externalOperationInfo(service: string, operation: string): ExternalOperationInfo | undefined {
  return service === "github" && Object.hasOwn(GITHUB_OPERATIONS, operation) ? GITHUB_OPERATIONS[operation as GithubOperation] : undefined;
}

/** O destino por extenso: o alvo e, entre parenteses, a branch e o numero. */
function destinationText(destination: ExternalDestinationText): string {
  const where = [destination.branch ? `branch ${destination.branch}` : undefined, destination.number ? `#${destination.number}` : undefined].filter((part) => part !== undefined);
  return `${destination.target}${where.length > 0 ? ` (${where.join(", ")})` : ""}`;
}

/** A escrita como o log da execução a guarda (`external.write`), sem o id da chamada. */
type ExternalWriteRecord = Omit<AgentRunUpdateData<"external.write">, "toolCallId">;
type ExternalDestinationText = NonNullable<ExternalWriteRecord["destination"]>;

/** A acao por extenso: o rotulo da operacao e o destino ja normalizado. */
export function describeExternalWriteAction(label: string, destination: ExternalDestinationText | undefined): string {
  return destination ? `${label} em ${destinationText(destination)}` : label;
}

/** A escrita que o catalogo do servico nao conhece. */
export const uncataloguedWriteLabel = (service: string, tool: string): string => `Usar ${tool} (${service}), uma ferramenta de escrita fora do catálogo`;

const OUTCOME_LABELS = { held: "Retida, não foi enviada", sent: "Enviada, resultado não confirmado", done: "Feita", failed: "Falhou" } as const;

const AUTHORIZATION_LABELS = {
  rule: "Saiu pela regra do repositório escolhido",
  permission: "Saiu pela sua permissão",
  approval: "Saiu com a sua aprovação",
} as const;

/**
 * O que a aba "Processo" diz de uma escrita do log da execucao (historia 11 da spec #569), igual no rastro da conversa e na
 * pagina da execucao. `title` e a acao com o destino; `summary`, o desfecho e o que a liberou.
 */
export function externalWriteText(write: ExternalWriteRecord) {
  const action = externalOperationInfo(write.service, write.operation)?.label ?? uncataloguedWriteLabel(write.service, write.tool);
  const destination = write.destination ? destinationText(write.destination) : undefined;
  const outcome = OUTCOME_LABELS[write.outcome];
  const authorization = write.authorizedBy ? AUTHORIZATION_LABELS[write.authorizedBy] : undefined;
  return {
    action,
    destination,
    outcome,
    authorization,
    title: describeExternalWriteAction(action, write.destination),
    summary: authorization ? `${outcome} · ${authorization}` : outcome,
  };
}

/** O `code` do 409 de quem escolhe um repositorio publico sem ter confirmado o aviso: nada foi gravado. */
export const PUBLIC_REPOSITORY_CODE = "public_repository";
/** O mesmo quando nao deu para saber se o repositorio e publico. */
export const UNKNOWN_REPOSITORY_VISIBILITY_CODE = "repository_visibility_unknown";

export interface ChosenRepositoryDto {
  /** `dono/repositorio`, em minusculas. */
  repository: string;
  /** O que se sabia ao escolher; `null`: nao deu para conferir. `false` tambem para o que o GitHub nao mostra sem chave. */
  public: boolean | null;
  createdAt: string;
}

export interface ChosenRepositoriesDto {
  repositories: ChosenRepositoryDto[];
}

/**
 * `pending`: espera a pessoa. `approved`: a pessoa disse sim e o worker ainda nao saiu. `executing`: a chamada esta no ar.
 * `done` e `failed`: o desfecho. `rejected`: a pessoa disse nao, e nada foi enviado. `unknown`: o worker parou no meio e a
 * acao pode ou nao ter valido; ela nao se repete. `expired`: passou o prazo sem resposta.
 */
export const EXTERNAL_WRITE_STATUSES = ["pending", "approved", "executing", "done", "rejected", "failed", "unknown", "expired"] as const;
export type ExternalWriteStatus = (typeof EXTERNAL_WRITE_STATUSES)[number];

/** Um parametro da chamada, com o nome que a pessoa le. O `value` vai inteiro. */
export interface ExternalWriteFieldDto {
  label: string;
  value: string;
}

/** O que o cartao mostra: a acao com o destino por extenso e cada parametro. */
export interface ExternalWriteCardDto {
  action: string;
  fields: ExternalWriteFieldDto[];
}

export interface ExternalWriteRequestDto extends ExternalWriteCardDto {
  id: string;
  runId: string;
  threadId: string;
  /** O nome da chave no vault, que e o do servico (`github`). */
  service: string;
  status: ExternalWriteStatus;
  /** A execucao leu conteudo de fora antes de pedir (ADR 0082): o cartao avisa. */
  readOutside: boolean;
  createdAt: string;
  /** O que o servico respondeu, ou por que a acao nao rodou. */
  detail?: string;
  /** So quando a pessoa pode "sempre permitir" o que este pedido faz: o que seria liberado. */
  alwaysAllow?: { action: string; target: string };
}

export interface ExternalWriteRequestListDto {
  requests: ExternalWriteRequestDto[];
}

/** Uma permissao que a pessoa deu pelo cartao ("sempre permitir"): aquela operacao, naquele destino. */
export interface ExternalWritePermissionDto {
  service: string;
  operation: string;
  /** No GitHub, `dono/repositorio`. */
  target: string;
  /** O nome da operacao como a pessoa o le. */
  action: string;
  /** O que se sabia do destino ao liberar; `null`: nao deu para conferir. */
  public: boolean | null;
  createdAt: string;
  /** A operacao e da linha "Livre": escolher o repositorio em Configuracoes tambem a libera. */
  freeLine: boolean;
}

export interface ExternalWritePermissionsDto {
  permissions: ExternalWritePermissionDto[];
}
