import { lstatSync, type Stats } from "node:fs";
import { sep } from "node:path";

/**
 * Os utilitários mínimos que todos os módulos do motor repetiam: o teste de "arquivo não
 * existe", a mensagem de um erro desconhecido, o caminho em `/` e o `lstat` que devolve
 * `null` em vez de lançar. Não há regra de negócio aqui — só o que estava copiado em
 * quatro ou cinco arquivos.
 */

/** O erro é "o arquivo não existe" (`ENOENT`)? */
export function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "ENOENT"
  );
}

/** A mensagem de um erro desconhecido, para compor as mensagens do CLI. */
export function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** O caminho com separador `/`, em qualquer sistema. */
export function posix(path: string): string {
  return path.split(sep).join("/");
}

/** O `lstat` do caminho, ou `null` quando ele não existe (ou não pode ser lido). */
export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** Texto que não é vazio (nem só espaço). */
export function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}
