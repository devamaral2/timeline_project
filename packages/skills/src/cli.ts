import { readInventory, type SkillEntry } from "./inventory";

export interface CliContext {
  /** Diretório do checkout; tudo é lido daqui para baixo. */
  cwd: string;
  /** Saída normal, uma chamada por bloco escrito. */
  stdout: (text: string) => void;
  /** Saída de erro e de uso. */
  stderr: (text: string) => void;
}

export const USAGE = "Uso: pnpm skills list [--json]";

/**
 * Entrada única do CLI: recebe `argv` sem o executável e o contexto de execução,
 * devolve o código de saída. O binário (`bin.ts`) só repassa `process.argv`.
 */
export async function runCli(argv: string[], context: CliContext): Promise<number> {
  const [command, ...rest] = argv;

  if (command === "list") {
    return list(rest, context);
  }

  context.stderr(`${command ? `Comando desconhecido: ${command}` : "Falta o comando"}\n${USAGE}\n`);
  return 1;
}

async function list(argv: string[], context: CliContext): Promise<number> {
  const unknown = argv.filter((arg) => arg !== "--json");
  if (unknown.length > 0) {
    context.stderr(`Argumento desconhecido: ${unknown.join(" ")}\n${USAGE}\n`);
    return 1;
  }

  const skills = readSkills(context);
  if (skills === null) {
    return 1;
  }

  const json = argv.includes("--json");
  context.stdout(json ? renderJson(skills) : renderHuman(skills));
  return 0;
}

function readSkills(context: CliContext): SkillEntry[] | null {
  try {
    return readInventory(context.cwd);
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return null;
  }
}

function renderJson(skills: SkillEntry[]): string {
  return `${JSON.stringify({ version: 1, skills }, null, 2)}\n`;
}

function renderHuman(skills: SkillEntry[]): string {
  if (skills.length === 0) {
    return "Nenhuma skill em .agents/skills\n";
  }
  const width = Math.max(...skills.map((skill) => skill.name.length));
  return skills
    .map((skill) => {
      const status = skill.valid ? "ok" : `invalida (${skill.problems.join(", ")})`;
      return `${skill.name.padEnd(width)}  ${status}  ${skill.hash ?? "-"}  ${skill.origin}\n`;
    })
    .join("");
}
