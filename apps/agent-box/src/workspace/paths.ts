import { lstat, readlink, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/** `read`: o workspace e as pastas so de leitura (as saidas longas). `write`: so o workspace. */
export type PathMode = "read" | "write";

export interface WorkspacePaths {
  /** A raiz do workspace, ja sem symlinks. */
  readonly root: string;
  /** O diretorio de trabalho do coder: dentro da raiz, a base dos caminhos relativos e o cwd do `bash`. */
  readonly cwd: string;
  /**
   * O caminho absoluto e sem symlinks de `input`, ou erro se ele sai do workspace (`..`, caminho absoluto de fora, symlink que
   * aponta para fora, inclusive pendurado). Aceita um caminho que ainda nao existe: vale o do ancestral que existe.
   */
  resolve(input: string, mode?: PathMode): Promise<string>;
}

export interface WorkspacePathsOptions {
  /** `WORKSPACE_ROOT`. */
  root: string;
  /** Relativo a raiz (ou absoluto de dentro dela). Sem valor, a propria raiz. */
  cwd?: string;
  /** Pastas que o modelo pode ler, mas nunca gravar: onde a saida longa de um comando e guardada. */
  readOnlyRoots?: readonly string[];
}

const MAX_LINK_HOPS = 40;

const isWithin = (root: string, candidate: string): boolean => {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * O caminho real de `absolute`, resolvendo symlinks no trecho que existe. O que ainda nao existe entra como veio, sobre o
 * ancestral real. Um symlink pendurado e seguido pelo alvo dele: criar o arquivo escreveria no alvo.
 */
async function canonical(absolute: string, hops = 0): Promise<string> {
  if (hops > MAX_LINK_HOPS) throw new Error(`Too many levels of symbolic links: ${absolute}`);
  const missing: string[] = [];
  let current = resolve(absolute);
  for (;;) {
    try {
      const real = await realpath(current);
      return missing.length > 0 ? join(real, ...missing.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ELOOP") throw new Error(`Too many levels of symbolic links: ${absolute}`);
      let isLink = false;
      try {
        isLink = (await lstat(current)).isSymbolicLink();
      } catch {
        // Nao existe nem como link: sobe um nivel.
      }
      if (isLink) {
        const target = resolve(dirname(current), await readlink(current));
        const resolved = await canonical(target, hops + 1);
        return missing.length > 0 ? join(resolved, ...missing.reverse()) : resolved;
      }
      const parent = dirname(current);
      if (parent === current) return resolve(absolute);
      missing.push(basename(current));
      current = parent;
    }
  }
}

export async function createWorkspacePaths(options: WorkspacePathsOptions): Promise<WorkspacePaths> {
  let root: string;
  try {
    root = await realpath(options.root);
    if (!(await lstat(root)).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Error(`WORKSPACE_ROOT must be an existing directory: ${options.root}`);
  }
  const readOnly = await Promise.all((options.readOnlyRoots ?? []).map((path) => canonical(path)));
  const outside = (input: string) =>
    new Error(`The path "${input}" is outside the workspace (${root}). Use a path inside it; relative paths start at the working directory.`);

  const cwdInput = options.cwd ?? ".";
  const cwd = await canonical(isAbsolute(cwdInput) ? cwdInput : join(root, cwdInput));
  if (!isWithin(root, cwd)) throw outside(cwdInput);

  return {
    root,
    cwd,
    async resolve(input, mode = "read") {
      const absolute = await canonical(isAbsolute(input) ? input : join(cwd, input));
      if (isWithin(root, absolute)) return absolute;
      if (mode === "read" && readOnly.some((folder) => isWithin(folder, absolute))) return absolute;
      throw outside(input);
    },
  };
}
