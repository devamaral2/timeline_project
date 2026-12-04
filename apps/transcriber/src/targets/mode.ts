import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Onde o serviço busca pedidos: só a produção, só as worktrees desta máquina, ou os dois. */
export const MODES = ["production", "local", "both"] as const;
export type Mode = (typeof MODES)[number];

export const DEFAULT_MODE: Mode = "both";

/** Nomes em português que o comando aceita além dos do arquivo. */
const ALIASES: Record<string, Mode> = {
  producao: "production",
  "produção": "production",
  prod: "production",
  worktrees: "local",
  local: "local",
  locais: "local",
  ambos: "both",
  tudo: "both",
};

export function parseMode(raw: string): Mode | null {
  const value = raw.trim().toLowerCase();
  if ((MODES as readonly string[]).includes(value)) return value as Mode;
  return Object.hasOwn(ALIASES, value) ? (ALIASES[value] ?? null) : null;
}

export function modeLabel(mode: Mode): string {
  return { production: "só a produção", local: "só as worktrees desta máquina", both: "produção e worktrees" }[mode];
}

type Env = Record<string, string | undefined>;

/** O arquivo que guarda a escolha. Fica fora do repositório e vale para o serviço instalado, sem reiniciar. */
export function modeFilePath(env: Env): string {
  if (env.TRANSCRIBER_MODE_FILE) return env.TRANSCRIBER_MODE_FILE;
  const home = env.HOME ?? homedir();
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "braid-transcriber", "mode");
}

export interface ModeReading {
  mode: Mode;
  /** O arquivo existe mas não diz um modo válido: vale o padrão, e quem lê deve avisar. */
  invalid: string | null;
}

/** Sem arquivo, vale o padrão (`both`). Um conteúdo que não é um modo também cai no padrão, sem derrubar o serviço. */
export async function readMode(file: string): Promise<ModeReading> {
  const content = await readFile(file, "utf8").catch(() => null);
  if (content === null || content.trim() === "") return { mode: DEFAULT_MODE, invalid: null };
  const mode = parseMode(content);
  return mode ? { mode, invalid: null } : { mode: DEFAULT_MODE, invalid: content.trim().slice(0, 40) };
}

export async function writeMode(file: string, mode: Mode): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${mode}\n`, { mode: 0o600 });
  await rename(temp, file);
}
