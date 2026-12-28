/**
 * Abrir, de longe, uma pasta do computador da pessoa (ADR 0102): ela navega pelas pastas de um computador ligado, no web ou no Android,
 * e abre uma, que vira um projeto ligado a ela naquele computador (a **Ligacao com a pasta**). A API so repassa: o pedido vai ao app
 * pelo long poll das ordens (ADR 0093) e a resposta volta por `POST .../folders/:requestId/answer`; nada disto e gravado no servidor.
 *
 * O caminho e sempre **relativo a pasta pessoal** de quem usa o computador (`""` e ela mesma, `projetos/braid` uma dentro dela): o nome
 * de usuario do sistema e o caminho inteiro nunca saem de la. Pasta oculta (`.ssh`, `.config`) nao aparece nem se abre.
 *
 *  - `POST /api/ai/machines/:machineId/folders`: as pastas dentro de uma (`MachineFoldersInput`, resposta `MachineFoldersDto`).
 *  - `POST /api/ai/machines/:machineId/folders/open`: abre como projeto (`OpenMachineFolderInput`, resposta `OpenedMachineFolderDto`).
 *  - `POST /api/ai/machines/:machineId/folders/:requestId/answer`: so do app do computador (`MachineFolderAnswer`).
 */
import type { ProjectDto } from "./tasks/task.dto";

/** Quanto a pessoa espera o computador responder. Passado isto o pedido some, e o app nao o recebe mais. */
export const MACHINE_FOLDERS_WAIT_SECONDS = 15;
/** Quantas pastas uma leitura traz; o resto fica de fora, com `truncated`. A resposta inteira cabe no teto comum de corpo do gateway. */
export const MAX_MACHINE_FOLDERS = 300;
export const MAX_MACHINE_FOLDER_NAME = 255;
export const MAX_MACHINE_FOLDER_PATH = 1024;

/** O nome de uma pasta que se mostra e se abre: sem barra, sem sinal de controle, sem ponto no comeco (oculta, `.` e `..`). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: recusar o caractere de controle e o que a regra faz.
export const MACHINE_FOLDER_NAME_PATTERN = /^[^./\\\u0000-\u001f\u007f][^/\\\u0000-\u001f\u007f]*$/;

/** O caminho relativo a pasta pessoal: `""`, ou nomes de pasta separados por uma barra. Nada de `/etc`, `~`, `..` nem pasta oculta. */
export function machineFolderPathValid(path: string): boolean {
  if (path === "") return true;
  if (path.length > MAX_MACHINE_FOLDER_PATH) return false;
  return path.split("/").every((name) => name.length <= MAX_MACHINE_FOLDER_NAME && name !== "~" && MACHINE_FOLDER_NAME_PATTERN.test(name));
}

export interface MachineFoldersInput {
  /** `""` e a pasta pessoal. */
  path: string;
}

/** Uma pasta como o app a conta. `projectId` e o do projeto ligado a ela naquele computador, `null` sem ligacao. */
export interface MachineFolderReport {
  name: string;
  /** Tem um repositorio git. */
  repository: boolean;
  projectId: string | null;
}

/** Uma pasta na leitura: o projeto ja resolvido, para a tela o desenhar. */
export interface MachineFolderDto {
  name: string;
  repository: boolean;
  project: ProjectDto | null;
}

/** A pasta pedida e as que ha dentro dela, por nome. */
export interface MachineFoldersDto {
  path: string;
  repository: boolean;
  project: ProjectDto | null;
  folders: MachineFolderDto[];
  /** Ha mais pastas do que as que vieram. */
  truncated: boolean;
}

export interface OpenMachineFolderInput {
  /** A pasta pessoal inteira nao se abre: o caminho nao pode ser vazio. */
  path: string;
  /** O nome do projeto. Um que ja existe (sem distinguir maiusculas) e reaproveitado; um novo e criado. */
  name: string;
  /** A pessoa ja disse que troca a pasta que o projeto tinha nesse computador (`project_has_folder`). */
  replace?: boolean;
}

export interface OpenedMachineFolderDto {
  project: ProjectDto;
  /** O projeto nasceu agora. */
  created: boolean;
}

/** A ordem de ler as pastas dentro de uma. Sem "aceitar": o pedido so existe enquanto a pessoa espera a resposta. */
export interface MachineFoldersOrder {
  id: string;
  kind: "folders";
  path: string;
}

/** A ordem de ligar um projeto a uma pasta. Sem `replace`, o projeto que ja tem outra pasta ali nao muda (`project_has_folder`). */
export interface MachineLinkFolderOrder {
  id: string;
  kind: "link_folder";
  path: string;
  projectId: string;
  replace: boolean;
}

export type MachineFolderOrder = MachineFoldersOrder | MachineLinkFolderOrder;

/** Por que o app nao cumpriu: a pasta nao existe (ou nao se abre), o projeto ja tem outra pasta ali, ou deu errado. */
export const MACHINE_FOLDER_REFUSALS = ["folder_not_found", "project_has_folder", "folder_failed"] as const;
export type MachineFolderRefusal = (typeof MACHINE_FOLDER_REFUSALS)[number];

export type MachineFolderAnswer =
  | { result: "folders"; repository: boolean; projectId: string | null; folders: MachineFolderReport[]; truncated: boolean }
  | { result: "linked" }
  | { result: "refused"; reason: MachineFolderRefusal };

/** Os `code` das recusas (409); as telas os traduzem. */
export const MACHINE_FOLDER_ERROR_CODES = [...MACHINE_FOLDER_REFUSALS, "machine_offline", "machine_no_answer", "folders_busy"] as const;
export type MachineFolderErrorCode = (typeof MACHINE_FOLDER_ERROR_CODES)[number];
export const MACHINE_FOLDER_ERROR_MESSAGES: Record<MachineFolderErrorCode, string> = {
  folder_not_found: "Essa pasta não está mais no computador.",
  project_has_folder: "Esse projeto já está ligado a outra pasta nesse computador.",
  folder_failed: "O computador não conseguiu abrir essa pasta.",
  machine_offline: "Esse computador está desligado. Abra o app dele e tente de novo.",
  machine_no_answer: "O computador não respondeu. Veja se o app Candeia está aberto nele e tente de novo.",
  folders_busy: "O computador ainda está respondendo aos pedidos anteriores. Espere um pouco e tente de novo.",
};
