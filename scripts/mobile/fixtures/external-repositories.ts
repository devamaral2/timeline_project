/**
 * Fixtures dos repositórios do agente (#576): as respostas de `/api/ai/repositories` e `/api/ai/permissions`, validadas pelos
 * schemas do contrato, os corpos das recusas como a API os manda (`{ error, ...detalhes }`), os textos da tela do web
 * (`lib/external-repositories/texts.ts`) e os casos da regra do `dono/nome`, para o Android dizer e recusar o mesmo.
 */
import {
  type ChosenRepositoryDto,
  type ExternalWritePermissionDto,
  GITHUB_OPERATIONS,
  githubRepository,
  PUBLIC_REPOSITORY_CODE,
  UNKNOWN_REPOSITORY_VISIBILITY_CODE,
} from "../../../packages/contracts/src/external-writes";
import { chosenRepositoriesSchema, chosenRepositorySchema, externalWritePermissionsSchema } from "../../../packages/contracts/src/schemas";
import { REPOSITORIES_TEXTS } from "@/lib/external-repositories/texts";

/** Meio-dia em UTC: o dia é o mesmo em qualquer fuso em que o teste rode. */
const CHOSEN_AT = "2026-12-26T12:00:00.000Z";

const chosen = (repository: string, isPublic: boolean | null = false): ChosenRepositoryDto => ({ repository, public: isPublic, createdAt: CHOSEN_AT });

const repositories = (...rows: ChosenRepositoryDto[]) => chosenRepositoriesSchema.parse({ repositories: rows });

/** `action` e `freeLine` saem do catálogo do contrato, como a API os monta. */
const permission = (operation: keyof typeof GITHUB_OPERATIONS, target: string, isPublic: boolean | null = false): ExternalWritePermissionDto => ({
  service: "github",
  operation,
  target,
  action: GITHUB_OPERATIONS[operation].label,
  public: isPublic,
  createdAt: CHOSEN_AT,
  freeLine: GITHUB_OPERATIONS[operation].level === "free",
});

const permissions = (...rows: ExternalWritePermissionDto[]) => externalWritePermissionsSchema.parse({ permissions: rows });

const PRIVATE = chosen("ana/app");
const PUBLIC = chosen("ana/site", true);
const UNCHECKED = chosen("zed/lib", null);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) ?? null }));

/** Os textos sem argumento. `visitor` fica de fora: o app nao tem o visitante so leitura do web (ADR 0027). */
const plainTexts = Object.fromEntries(
  Object.entries(REPOSITORIES_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor"),
);

const NAMES: [string, string][] = [
  ["ana", "app"],
  ["Ana", "My.App_2-x"],
  ["a".repeat(39), "b".repeat(100)],
  ["a".repeat(40), "app"],
  ["ana", "b".repeat(101)],
  ["-ana", "app"],
  ["ana", "."],
  ["ana", ".."],
  ["ana", ".github"],
  ["ana", ""],
  ["", "app"],
  ["an a", "app"],
  ["ana", "a pp"],
  ["ana", "app?x=1"],
  ["joão", "app"],
];

export function externalRepositoriesFixtures() {
  return {
    "external-repositories-empty": repositories(),
    "external-repositories-mixed": repositories(PRIVATE, PUBLIC, UNCHECKED),
    "external-repositories-private": repositories(PRIVATE),
    /** O que o `PUT` devolve: o repositório privado, o público depois do aviso e o que não deu para conferir. */
    "external-repository-chosen": chosenRepositorySchema.parse(chosen("bia/api")),
    "external-repository-chosen-public": chosenRepositorySchema.parse(chosen("ana/blog", true)),
    "external-repository-chosen-unknown": chosenRepositorySchema.parse(chosen("ana/blog", null)),
    "external-repository-refusal-public": {
      error: "Este repositório é público: o agente poderá publicar nele sem perguntar. Confirme para escolher.",
      code: PUBLIC_REPOSITORY_CODE,
    },
    "external-repository-refusal-unknown": {
      error: "Não deu para conferir se este repositório é público. Se for, o agente poderá publicar nele sem perguntar. Confirme para escolher.",
      code: UNKNOWN_REPOSITORY_VISIBILITY_CODE,
    },
    /** Um 409 sem `code`, que não é pedido de aviso: a API não o manda nesta rota. */
    "external-repository-refusal-other": { error: "Outra recusa." },
    "external-permissions-empty": permissions(),
    /** Uma que não é da linha "Livre" e uma que é, no repositório escolhido; e duas fora da lista de escolhidos. */
    "external-permissions-mixed": permissions(
      permission("commit.default_branch", "ana/app"),
      permission("issue.comment", "ana/app"),
      permission("pull_request.create", "bia/web", true),
      permission("pull_request.merge", "zed/tool", null),
    ),
    "external-repositories-texts": {
      plain: plainTexts,
      confirmTitle: cases(REPOSITORIES_TEXTS.confirmTitle, [["ana/site"]]),
      removeLabel: cases(REPOSITORIES_TEXTS.removeLabel, [["ana/app"]]),
      removeFailed: cases(REPOSITORIES_TEXTS.removeFailed, [["ana/app"]]),
      added: cases(REPOSITORIES_TEXTS.added, [["ana/app"]]),
      removed: cases(REPOSITORIES_TEXTS.removed, [["ana/app"]]),
      since: cases(REPOSITORIES_TEXTS.since, [["26/12/2026"]]),
      removePermissionLabel: cases(REPOSITORIES_TEXTS.removePermissionLabel, [["Criar uma issue", "ana/app"]]),
      removePermissionFailed: cases(REPOSITORIES_TEXTS.removePermissionFailed, [["Criar uma issue", "ana/app"]]),
      permissionRemoved: cases(REPOSITORIES_TEXTS.permissionRemoved, [["Criar uma issue", "ana/app"]]),
      permissionRemovedStillChosen: cases(REPOSITORIES_TEXTS.permissionRemovedStillChosen, [["Criar uma issue", "ana/app"]]),
    },
    "external-repositories-names": { githubRepository: cases(githubRepository, NAMES) },
  };
}
