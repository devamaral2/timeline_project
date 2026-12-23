import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** O nome da pasta do estado do box dentro de `WORKSPACE_ROOT`: nenhum projeto pode se chamar assim (`projectFolder`). */
export const STATE_FOLDER = ".box";

/** Onde o box guarda o que e dele: o diario, as posses e as saidas longas. Fora da pasta de qualquer projeto. */
export interface StatePaths {
  readonly journal: string;
  readonly posses: string;
  /** A posse da tela (ADR 0065), separada: nao conta no teto de execucoes com workspace. */
  readonly screen: string;
  readonly spill: string;
  /** As pastas pessoais do terminal, uma por execucao. */
  readonly home: string;
}

/** As pastas do estado dentro de `stateRoot` (no modo `container`, `WORKSPACE_ROOT/.box`; no modo `local`, fora dos arquivos do dono). */
export const statePathsAt = (stateRoot: string): StatePaths => ({
  journal: join(stateRoot, "journal"),
  posses: join(stateRoot, "posses"),
  screen: join(stateRoot, "screen"),
  spill: join(stateRoot, "spill"),
  home: join(stateRoot, "home"),
});

export const statePaths = (workspaceRoot: string): StatePaths => statePathsAt(join(workspaceRoot, STATE_FOLDER));

/** Um identificador seguro para nome de arquivo: o do token e o da chave podem trazer caracteres que um caminho nao aceita. */
export const fileKey = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 40);

/** O que um projeto pode ser como nome de pasta: sem `/`, sem `..`, sem ponto na frente (nao alcanca `.box` nem sobe um nivel). */
const PROJECT_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;

/** A pasta do workspace de um projeto, ou o motivo de nao haver (o token vem sem projeto ou com um id que nao serve de pasta). */
export function projectFolder(workspaceRoot: string, projectId: string | undefined): { folder: string } | { error: string } {
  if (projectId === undefined || projectId === "") return { error: "Esta execução não tem projeto: o workspace do box é o de um projeto." };
  if (!PROJECT_ID.test(projectId)) return { error: "O projeto desta execução não serve de nome de pasta do workspace." };
  return { folder: join(workspaceRoot, projectId) };
}

/** Grava um JSON por inteiro ou nao grava: escreve ao lado e renomeia, para um restart no meio nao deixar meio arquivo. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
  await rename(temporary, path);
}

export async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Cria as pastas do estado (e a raiz do workspace, se faltar). */
export async function ensureState(paths: StatePaths): Promise<void> {
  for (const folder of [paths.journal, paths.posses, paths.spill, paths.home]) await mkdir(folder, { recursive: true, mode: 0o700 });
}

/** Apaga as pastas do diario, das saidas longas e pessoais das execucoes que ninguem toca ha mais de `ttlMs`: uma execucao acabada nao pede o diario de volta. */
export async function sweepState(paths: StatePaths, ttlMs: number, now: number): Promise<number> {
  let removed = 0;
  for (const parent of [paths.journal, paths.spill, paths.home]) {
    for (const name of await readdir(parent).catch(() => [] as string[])) {
      const folder = join(parent, name);
      const info = await stat(folder).catch(() => undefined);
      if (info && now - info.mtimeMs > ttlMs) {
        await rm(folder, { recursive: true, force: true });
        removed += 1;
      }
    }
  }
  return removed;
}
