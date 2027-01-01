import type { ProjectSummaryDto } from "@repo/contracts";
import { PROJECTS_TEXTS as TEXTS } from "./texts";

/** Onde a pessoa diz que está o código do projeto novo. */
export const CODE_PLACES = ["github", "folder", "none"] as const;
export type CodePlace = (typeof CODE_PLACES)[number];

export const CODE_PLACE_LABELS: Record<CodePlace, string> = { github: TEXTS.codeGithub, folder: TEXTS.codeFolder, none: TEXTS.codeNone };

type ProjectCode = { repository: string | null; computers: readonly { name: string }[] };

/** A origem do código numa linha: o repositório e os computadores em que o projeto tem uma pasta. */
export function projectCodeText({ repository, computers }: ProjectCode): string {
  return [...(repository ? [repository] : []), ...computers.map(({ name }) => TEXTS.folderOn(name))].join(" · ") || TEXTS.noCode;
}

/** A primeira linha escrita da descrição, para a lista; vazia sem descrição. */
export function projectSummaryLine({ description }: Pick<ProjectSummaryDto, "description">): string {
  return description.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

export const githubPage = (repository: string): string => `https://github.com/${repository}`;
