import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { DEVICE_KEY_PREFIX } from "@repo/contracts/device-key";
import { errorMessage } from "../error-message";
import type { CommandRunner } from "../executors/command-runner";
import type { Logger } from "../logger";
import type { Target, WorkerApi, WorkerTargets } from "../ports";
import { DEFAULT_MODE, type Mode, type ModeReading, modeLabel } from "./mode";

/** Onde cada checkout guarda a chave do transcritor (`pnpm worktree:transcriber-key`). A pasta é ignorada pelo Git. */
const KEY_FILE = join(".agents", "runtime", "transcriber-key.json");
/** A porta do Auth da principal quando o `.env.local` dela não diz outra (a do `.env.example`). */
const MAIN_AUTH_PORT = "3002";

export interface LocalTargetsDeps {
  /** Qualquer pasta do repositório: dela o `git` lista todos os checkouts. */
  repoDir: string;
  run: CommandRunner;
  createApi(apiUrl: string, deviceKey: string): WorkerApi;
  log: Logger;
}

/**
 * Os destinos desta máquina (ADR 0029): cada checkout do repositório que tem a própria chave de dispositivo. O endereço
 * nunca vem de um arquivo: é sempre o loopback, na porta do Auth que o `.env.local` do checkout diz. Assim a chave
 * lida aqui não sai da máquina, e uma porta que mudou não deixa nada velho para trás.
 */
export class LocalWorktreeTargets implements WorkerTargets {
  /** O último problema avisado por checkout, para não repetir a mesma linha a cada volta. */
  private readonly warned = new Map<string, string>();

  constructor(private readonly deps: LocalTargetsDeps) {}

  async list(): Promise<Target[]> {
    const { repoDir, run, createApi } = this.deps;
    const { stdout } = await run("git", ["-C", repoDir, "worktree", "list", "--porcelain"], { signal: new AbortController().signal });
    const paths = stdout
      .split("\n")
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice("worktree ".length));

    const targets: Target[] = [];
    const names = new Set<string>();
    // O git lista primeiro o checkout principal.
    for (const [index, path] of paths.entries()) {
      const found = await this.read(path, index === 0);
      if (!found) continue;
      const base = index === 0 ? "principal" : basename(path);
      let name = base;
      for (let suffix = 2; names.has(name); suffix += 1) name = `${base}-${suffix}`;
      names.add(name);
      targets.push({ name, local: true, api: createApi(found.apiUrl, found.deviceKey) });
    }
    return targets;
  }

  private async read(path: string, isMain: boolean): Promise<{ apiUrl: string; deviceKey: string } | null> {
    // Uma worktree apagada à mão continua na lista do git até o `prune`.
    if (!(await stat(path).catch(() => null))) return null;
    const content = await readOptional(join(path, KEY_FILE));
    if (content === null) return null;

    const deviceKey = deviceKeyIn(content);
    if (!deviceKey) return this.skip(path, `${KEY_FILE} não tem uma chave de dispositivo; rode pnpm worktree:transcriber-key nela`);

    const env = (await readOptional(join(path, ".env.local"))) ?? "";
    const port = /^AUTH_PORT=(.*)$/m.exec(env)?.[1]?.trim() || (isMain ? MAIN_AUTH_PORT : "");
    if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65_535) {
      return this.skip(path, "o .env.local não tem um AUTH_PORT válido");
    }

    this.warned.delete(path);
    return { apiUrl: `http://127.0.0.1:${port}`, deviceKey };
  }

  private skip(path: string, reason: string): null {
    if (this.warned.get(path) !== reason) {
      this.warned.set(path, reason);
      this.deps.log.warn(`ignorando ${path}: ${reason}`);
    }
    return null;
  }
}

async function readOptional(file: string): Promise<string | null> {
  return readFile(file, "utf8").catch(() => null);
}

/** A chave guardada no arquivo, ou `null`. O conteúdo nunca vai para o log. */
function deviceKeyIn(content: string): string | null {
  try {
    const { key } = JSON.parse(content) as { key?: unknown };
    return typeof key === "string" && key.startsWith(DEVICE_KEY_PREFIX) ? key : null;
  } catch {
    return null;
  }
}

/**
 * Os destinos de agora, segundo o modo escolhido (`pnpm transcriber:mode`): a produção, quando configurada, e as worktrees
 * desta máquina. Se a descoberta falha, a produção segue atendida (quando o modo a inclui).
 */
export function combineTargets(
  production: Target | null,
  local: WorkerTargets,
  log: Logger,
  readCurrentMode: () => Promise<ModeReading> = async () => ({ mode: DEFAULT_MODE, invalid: null }),
): WorkerTargets {
  let lastFailure: string | null = null;
  let lastMode: Mode | null = null;
  let lastInvalid: string | null = null;
  return {
    async list() {
      const { mode, invalid } = await readCurrentMode();
      if (invalid !== lastInvalid && invalid) log.warn(`o arquivo do modo diz "${invalid}", que não é um modo; vale ${mode}`);
      lastInvalid = invalid;
      if (mode !== lastMode) {
        const missing = mode !== "local" && !production ? " (a produção não está configurada, então não há o que atender nela)" : "";
        log.info(`modo: ${modeLabel(mode)}${missing}`);
        lastMode = mode;
      }

      const fixed = mode !== "local" && production ? [production] : [];
      if (mode === "production") return fixed;
      try {
        const found = await local.list();
        lastFailure = null;
        return [...fixed, ...found];
      } catch (cause) {
        const failure = errorMessage(cause);
        if (failure !== lastFailure) log.warn(`não consegui listar as worktrees desta máquina: ${failure}`);
        lastFailure = failure;
        return production ? [production] : [];
      }
    },
  };
}
