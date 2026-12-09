import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * O settings de projeto do Pi: `.pi/settings.json`. Só `skills` interessa aqui, e
 * só o `!`/`+`/`-` dele mexe no conjunto descoberto (ver `patterns.ts`).
 *
 * O Pi só lê este arquivo depois que o projeto é confiado (trust); o relatório
 * aplica o que está declarado e avisa disso, porque fora do trust o conjunto real
 * é outro.
 */
export const PI_PROJECT_SETTINGS = ".pi/settings.json";

export interface PiProjectSettings {
  /** Os padrões de `skills` como estão no arquivo, sem interpretação. */
  skills: string[];
}

/** `null` quando o arquivo não existe; erro legível quando existe e não serve. */
export function readPiProjectSettings(cwd: string): PiProjectSettings | null {
  let text: string;
  try {
    text = readFileSync(join(cwd, PI_PROJECT_SETTINGS), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw new Error(`Não consegui ler ${PI_PROJECT_SETTINGS}: ${reason(error)}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`${PI_PROJECT_SETTINGS} não é JSON válido: ${reason(error)}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${PI_PROJECT_SETTINGS} precisa ser um objeto JSON`);
  }

  const declared = (raw as Record<string, unknown>).skills;
  if (declared === undefined) {
    return { skills: [] };
  }
  if (!Array.isArray(declared) || declared.some((entry) => typeof entry !== "string")) {
    throw new Error(`${PI_PROJECT_SETTINGS}: "skills" precisa ser uma lista de textos`);
  }
  return { skills: declared };
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: string }).code === "ENOENT"
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
