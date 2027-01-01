import { MACHINE_FOLDER_ERROR_MESSAGES, type MachineDto, type MachineFolderErrorCode } from "@repo/contracts";
import { ApiRequestError } from "@/lib/api/client-request";
import { FOLDER_TEXTS as TEXTS } from "./folder-texts";

/**
 * As regras da escolha de uma pasta do computador (ADR 0102): o caminho é relativo à pasta pessoal do computador, com `""` para ela mesma. Funções
 * puras, sem React, para o Android as reproduzir pelas fixtures.
 */

const MAX_PROJECT_NAME = 60;

export function folderInside(path: string, name: string): string {
  return path ? `${path}/${name}` : name;
}

export interface FolderCrumb {
  name: string;
  path: string;
}

/** A trilha até a pasta, da pasta pessoal até ela. */
export function folderCrumbs(path: string): FolderCrumb[] {
  const names = path ? path.split("/") : [];
  return [{ name: TEXTS.home, path: "" }, ...names.map((name, index) => ({ name, path: names.slice(0, index + 1).join("/") }))];
}

/** O nome sugerido para o projeto: o da pasta, cortado no limite do nome de projeto (em caracteres, não em unidades UTF-16). */
export function suggestedProjectName(path: string): string {
  return [...(path.split("/").at(-1) ?? "").trim()].slice(0, MAX_PROJECT_NAME).join("").trim();
}

export function projectNameValid(name: string): boolean {
  const length = [...name.trim()].length;
  return length >= 1 && length <= MAX_PROJECT_NAME;
}

/** O computador em que a tela começa: o primeiro ligado, na ordem da API; `undefined` sem nenhum. */
export function firstOnline(machines: readonly MachineDto[]): MachineDto | undefined {
  return machines.find((machine) => machine.online);
}

/** A linha de baixo de uma pasta: se é um repositório git e o projeto que ela já é. */
export function folderFacts(folder: { repository: boolean; project: { name: string } | null }): string {
  return [folder.repository ? TEXTS.repository : null, folder.project ? TEXTS.linked(folder.project.name) : null].filter(Boolean).join(" · ");
}

const isFolderErrorCode = (code: string | undefined): code is MachineFolderErrorCode =>
  code !== undefined && Object.hasOwn(MACHINE_FOLDER_ERROR_MESSAGES, code);

/** O que a API ou o computador recusou, em palavras da pessoa. */
export function folderFailureText(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return TEXTS.failed;
  if (error.kind === "not_found") return TEXTS.gone;
  return isFolderErrorCode(error.code) ? MACHINE_FOLDER_ERROR_MESSAGES[error.code] : TEXTS.failed;
}

/** O projeto de mesmo nome já tem outra pasta neste computador: a pessoa decide se troca. */
export function needsReplace(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "project_has_folder";
}
