/**
 * O arquivo dos pares de acesso, o mesmo que os hooks de worktree leem (`hook-lib.sh`) e o `pnpm secrets:env` escreve. Um
 * terminal que nao o carregou tambem sobe o app: o `exec.mjs` e o `secrets:check` completam o ambiente com ele.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isAccessName } from "./access.mjs";

export const accessFile = (env) => env.BRAID_OP_ENV_FILE || join(env.HOME || homedir(), ".config", "uwsm", "env.d", "90-secrets");

/** `env` mais os pares (so os com prefixo) que estao no arquivo. O que ja esta no ambiente vence. */
export function withFileAccess(env) {
  let text;
  try {
    text = readFileSync(accessFile(env), "utf8");
  } catch {
    return env;
  }
  const found = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9]*_OP_[A-Z_]+)=(.*)$/);
    if (!match || !isAccessName(match[1]) || env[match[1]]) continue;
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, "$2");
    if (value) found[match[1]] = value;
  }
  return { ...env, ...found };
}
