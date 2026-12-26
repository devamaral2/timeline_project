/**
 * As escritas num servico externo com a chave da pessoa (spec #569, ADR 0095): as permissoes, que a API grava, o worker le e as
 * telas mostram, e o pedido de aprovacao, como a API o entrega. Todo texto do cartao e montado pelo codigo do worker a partir
 * dos parametros, nunca escrito pelo agente. So a sessao da pessoa dona le, grava e decide. E JS de verdade, por isso tem o
 * subpath `@repo/contracts/external-writes`.
 */

/**
 * A operacao gravada quando a pessoa escolhe um repositorio: nele vale a linha "Livre" do catalogo do servico, e so ela.
 * Nenhum catalogo tem operacao com este nome; as demais permissoes gravam a operacao do catalogo (`pull_request.merge`).
 */
export const CHOSEN_REPOSITORY_OPERATION = "chosen_repository";

/** A identidade do turno que o sistema abre depois dos pedidos da execucao `runId`: o `id` dele na API de pedidos. */
export const continuationTurnId = (runId: string): string => `external-writes:${runId}`;

/**
 * Por que o pedido de uma execucao nesta situacao nao vale mais (`undefined` de entrada: a execucao nao existe, a conversa dela
 * foi apagada); nada quando ele segue valendo. A API confere ao decidir e o worker antes de executar.
 */
export function voidedRequestDetail(runStatus: string | undefined): string | undefined {
  if (runStatus === undefined) return "A conversa que pediu isto foi apagada. Nada foi enviado.";
  if (runStatus === "cancelled") return "A execução que pediu isto foi cancelada. Nada foi enviado.";
  if (runStatus === "failed") return "A execução que pediu isto falhou. Nada foi enviado.";
  return undefined;
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

/** O destino no GitHub: `dono/repositorio` em minusculas (o GitHub nao distingue a caixa), ou nada. */
export function githubRepository(owner: unknown, repo: unknown): string | undefined {
  if (typeof owner !== "string" || typeof repo !== "string" || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return undefined;
  return `${owner}/${repo}`.toLowerCase();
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
}

export interface ExternalWriteRequestListDto {
  requests: ExternalWriteRequestDto[];
}
