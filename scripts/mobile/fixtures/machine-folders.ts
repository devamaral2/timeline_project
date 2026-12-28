/**
 * Fixtures da tela "Abrir pasta" (ADR 0098): as respostas de `POST /api/ai/machines/{id}/folders` e `.../folders/open`, validadas pelos
 * schemas do contrato, os corpos das recusas como a API os manda (`{ error, code }`), os textos da tela do web
 * (`lib/machines/folder-texts.ts`) e as regras puras de `lib/machines/folders.ts`, para o Android dizer e decidir o mesmo.
 * O visitante só leitura do web (`FOLDER_TEXTS.visitor`) não existe no app e fica de fora.
 */
import "../css-stub";
import { ApiRequestError, type ApiFailureKind } from "../../../apps/web/src/lib/api/client-request";
import { FOLDER_TEXTS } from "../../../apps/web/src/lib/machines/folder-texts";
import {
  firstOnline, folderCrumbs, folderFacts, folderFailureText, folderInside, needsReplace, projectNameValid, suggestedProjectName,
} from "../../../apps/web/src/lib/machines/folders";
import { projectBackLink } from "../../../apps/web/src/lib/projects/project-origin";
import {
  MACHINE_FOLDER_ERROR_CODES, MACHINE_FOLDER_ERROR_MESSAGES, MACHINE_FOLDERS_WAIT_SECONDS, MAX_MACHINE_FOLDERS, machineFolderPathValid,
} from "../../../packages/contracts/src/machine-folders";
import {
  machineDtoSchema, machineFoldersInputSchema, machineFoldersSchema, openedMachineFolderSchema, openMachineFolderInputSchema, projectSchema,
} from "../../../packages/contracts/src/schemas";
import { TIMELINE_PROJECT } from "./project";

const SITE = projectSchema.parse({ id: "project-site", name: "Site", personal: false, glyph: "cluster", glyphChosen: false, hue: 338 });
const BRAID = projectSchema.parse(TIMELINE_PROJECT);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) ?? null }));

/** Os textos sem argumento. `visitor` fica de fora: o app não tem o visitante só leitura do web (ADR 0027). */
const plainTexts = Object.fromEntries(Object.entries(FOLDER_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor"));

const folder = (name: string, patch: { repository?: boolean; project?: typeof SITE | null } = {}) => ({ name, repository: false, project: null, ...patch });
const listing = (path: string, patch: Partial<{ repository: boolean; project: typeof SITE | null; folders: ReturnType<typeof folder>[]; truncated: boolean }> = {}) =>
  machineFoldersSchema.parse({ path, repository: false, project: null, folders: [], truncated: false, ...patch });

const machine = (id: number, name: string, online: boolean) =>
  machineDtoSchema.parse({
    id: `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`, name, os: "linux", appVersion: "0.4.2", online,
    lastSeenAt: online ? "2026-12-24T12:00:00.000Z" : "2026-12-24T09:50:00.000Z", programs: [], models: [],
  });

const KIND_OF_STATUS: Record<number, ApiFailureKind> = { 400: "invalid_input", 403: "forbidden", 404: "not_found", 409: "conflict", 503: "unavailable" };
/** `status` nulo é o erro que não veio da API (a internet que caiu); o resto, a recusa com o `code` que a API mandou. */
const failure = (status: number | null, code: string | null) =>
  status === null ? new Error("rede") : new ApiRequestError(KIND_OF_STATUS[status] ?? "unavailable", status, "POST", "/x", code ?? undefined);

const NAMES = ["", "projetos", "projetos/braid", "projetos/a b", "Documentos/ç", ".ssh", "projetos/.git", "a/../b", "~", "a//b", "/etc", "a\\b", "x".repeat(255), "x".repeat(256), `a/${"x".repeat(1022)}`];

export function machineFoldersFixtures() {
  return {
    /** Os computadores da tela: o primeiro ligado é o que ela abre, e o desligado não se escolhe. */
    "machine-folders-machines": {
      machines: [machine(3, "antigo", false), machine(1, "mesa-linux", true), machine(2, "notebook", true)],
      catalog: [],
    },
    "machine-folders-machines-offline": { machines: [machine(3, "antigo", false)], catalog: [] },
    "machine-folders-home": listing("", { folders: [folder("Documentos"), folder("projetos")] }),
    "machine-folders-projects": listing("projetos", {
      folders: [folder("braid", { repository: true }), folder("site", { repository: true, project: SITE }), folder("site-novo")],
    }),
    "machine-folders-repository": listing("projetos/braid", { repository: true, folders: [folder("apps")] }),
    "machine-folders-leaf": listing("projetos/site-novo"),
    "machine-folders-linked": listing("projetos/site", { repository: true, project: SITE }),
    "machine-folders-documents": listing("Documentos"),
    "machine-folders-truncated": listing("projetos", {
      truncated: true,
      folders: Array.from({ length: 3 }, (_, index) => folder(`pasta-${index + 1}`)),
    }),
    "machine-folder-opened": openedMachineFolderSchema.parse({ project: BRAID, created: true }),
    "machine-folder-opened-existing": openedMachineFolderSchema.parse({ project: SITE, created: false }),
    /** O corpo de cada recusa como a API o manda: `{ error, code }`, com o texto do contrato. */
    ...Object.fromEntries(
      MACHINE_FOLDER_ERROR_CODES.map((code) => [
        `machine-folder-refusal-${code.replaceAll("_", "-")}`,
        { error: MACHINE_FOLDER_ERROR_MESSAGES[code], code },
      ]),
    ),
    /** Os corpos que o app manda, conferidos pelos schemas de entrada do contrato (o corpo é fechado). */
    "machine-folders-inputs": {
      list: [machineFoldersInputSchema.parse({ path: "" }), machineFoldersInputSchema.parse({ path: "projetos/braid" })],
      open: [
        openMachineFolderInputSchema.parse({ path: "projetos/braid", name: "braid" }),
        openMachineFolderInputSchema.parse({ path: "projetos/site-novo", name: "Site", replace: true }),
      ],
    },
    "machine-folders-limits": {
      waitSeconds: MACHINE_FOLDERS_WAIT_SECONDS,
      maxFolders: MAX_MACHINE_FOLDERS,
      codes: [...MACHINE_FOLDER_ERROR_CODES],
      messages: MACHINE_FOLDER_ERROR_MESSAGES,
      /** O voltar dos detalhes do projeto aberto por esta tela. */
      projectBack: projectBackLink("user-1", "/user-1/pastas"),
    },
    "machine-folders-rules": {
      folderInside: cases(folderInside, [["", "projetos"], ["projetos", "braid"], ["a/b", "c d"]]),
      folderCrumbs: cases(folderCrumbs, [[""], ["projetos"], ["projetos/braid/apps"]]),
      suggestedProjectName: cases(suggestedProjectName, [
        ["projetos/braid"],
        ["braid"],
        ["projetos/  espaço  "],
        [`x/${"🌱".repeat(70)}`],
        [`x/${"a".repeat(59)}🌱b`],
        [`x/${"a".repeat(59)} ${"b".repeat(5)}`],
        [`x/${"a".repeat(80)}`],
        ["x/ção"],
      ]),
      projectNameValid: cases(projectNameValid, [
        ["braid"], [""], ["   "], ["a".repeat(60)], ["a".repeat(61)], ["🌱".repeat(60)], ["🌱".repeat(61)], [`  ${"a".repeat(60)}  `], ["\uFEFF"],
      ]),
      folderFacts: cases(folderFacts, [
        [{ repository: false, project: null }],
        [{ repository: true, project: null }],
        [{ repository: false, project: { name: "Site" } }],
        [{ repository: true, project: { name: "Site" } }],
      ]),
      firstOnline: cases((names: string[]) => {
        const list = names.map((entry, index) => machine(index + 1, entry.replace("!", ""), !entry.startsWith("!")));
        return firstOnline(list)?.name ?? null;
      }, [[[]], [["!antigo"]], [["!antigo", "mesa-linux", "notebook"]], [["mesa-linux", "!antigo"]]]),
      /** `[status, code]`: o texto que a pessoa lê. `null` no status é a rede que caiu. */
      folderFailureText: cases((status: number | null, code: string | null) => folderFailureText(failure(status, code)), [
        ...MACHINE_FOLDER_ERROR_CODES.map((code) => [409, code] as [number | null, string | null]),
        [409, "toString"], [409, "outro_codigo"], [409, null], [404, null], [404, "folder_not_found"], [500, null], [503, null], [400, "folder_failed"], [null, null],
      ]),
      needsReplace: cases((status: number | null, code: string | null) => needsReplace(failure(status, code)), [
        [409, "project_has_folder"], [409, "folder_failed"], [409, null], [500, "project_has_folder"], [null, null],
      ]),
      pathValid: cases(machineFolderPathValid, NAMES.map((name) => [name])),
    },
    "machine-folders-texts": {
      plain: plainTexts,
      offline: cases(FOLDER_TEXTS.offline, [["visto há 2 h"], ["visto agora há pouco"]]),
      truncated: cases(FOLDER_TEXTS.truncated, [[300], [3]]),
      linked: cases(FOLDER_TEXTS.linked, [["Site"]]),
      enter: cases(FOLDER_TEXTS.enter, [["braid"]]),
      already: cases(FOLDER_TEXTS.already, [["Site"]]),
      opened: cases(FOLDER_TEXTS.opened, [["braid", "mesa-linux"]]),
      replaceTitle: cases(FOLDER_TEXTS.replaceTitle, [["Site"]]),
    },
  };
}
