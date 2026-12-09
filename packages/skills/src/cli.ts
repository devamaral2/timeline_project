import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type ContextReason,
  type ContextReport,
  type ContextSkill,
  readContext,
  type ProviderContext,
} from "./context";
import {
  type Distribution,
  decide,
  DISTRIBUTION_FILE,
  DISTRIBUTION_VERSION,
  effective,
  isProvider,
  type Provider,
  PROVIDERS,
  readDistribution,
  writeDistribution,
} from "./distribution";
import { readInventory, SKILLS_DIRECTORY, type SkillEntry } from "./inventory";
import { type SyncReport, linkTarget, syncClaudeSkills } from "./sync";

export interface CliContext {
  /** Diretório do checkout; tudo é lido daqui para baixo. */
  cwd: string;
  /** Saída normal, uma chamada por bloco escrito. */
  stdout: (text: string) => void;
  /** Saída de erro e de uso. */
  stderr: (text: string) => void;
}

export const USAGE = [
  "Uso: pnpm skills list [--json]",
  "     pnpm skills enable <skill> --provider <provider> [--json]",
  "     pnpm skills disable <skill> --provider <provider> [--json]",
  "     pnpm skills context [--provider <provider>] [--json]",
  "     pnpm skills sync [--dry-run] [--json]",
].join("\n");

/**
 * Entrada única do CLI: recebe `argv` sem o executável e o contexto de execução,
 * devolve o código de saída. O binário (`bin.ts`) só repassa `process.argv`.
 */
export async function runCli(argv: string[], context: CliContext): Promise<number> {
  const [command, ...rest] = argv;

  if (command === "list") {
    return list(rest, context);
  }

  if (command === "enable" || command === "disable") {
    return setSkill(command === "enable", rest, context);
  }

  if (command === "context") {
    return showContext(rest, context);
  }

  if (command === "sync") {
    return sync(rest, context);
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

interface SetArguments {
  skill: string;
  provider: string;
  json: boolean;
}

/** Liga (ou desliga) a skill no provider pedido, gravando a decisão no contrato. */
async function setSkill(enabled: boolean, argv: string[], context: CliContext): Promise<number> {
  const parsed = parseSetArguments(argv);
  if (typeof parsed === "string") {
    context.stderr(`${parsed}\n${USAGE}\n`);
    return 1;
  }

  const skills = readSkills(context);
  if (skills === null) {
    return 1;
  }
  if (!skills.some((skill) => skill.name === parsed.skill)) {
    context.stderr(
      `Skill desconhecida: ${parsed.skill} (não existe em ${SKILLS_DIRECTORY})\n`,
    );
    return 1;
  }

  let distribution: Distribution;
  try {
    distribution = readDistribution(context.cwd);
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  const { distribution: next, changed } = decide(distribution, {
    skill: parsed.skill,
    provider: parsed.provider,
    enabled,
  });
  const file = join(context.cwd, DISTRIBUTION_FILE);
  if (changed || !existsSync(file)) {
    try {
      writeDistribution(context.cwd, next);
    } catch (error) {
      context.stderr(`Não consegui escrever ${DISTRIBUTION_FILE}: ${String(error)}\n`);
      return 1;
    }
  }

  const state = effective(next, parsed.skill, parsed.provider);
  const source = next.assignments[parsed.skill]?.[parsed.provider] === undefined ? "padrão" : "exceção";
  const result = {
    version: DISTRIBUTION_VERSION,
    file: DISTRIBUTION_FILE,
    skill: parsed.skill,
    provider: parsed.provider,
    enabled: state,
    source,
    changed,
  };
  context.stdout(
    parsed.json
      ? `${JSON.stringify(result, null, 2)}\n`
      : `${result.skill}  ${state ? "ligada" : "desligada"} em ${result.provider} (${source})  ${DISTRIBUTION_FILE}\n`,
  );
  return 0;
}

function parseSetArguments(argv: string[]): SetArguments | string {
  const unknown: string[] = [];
  let skill: string | undefined;
  let provider: string | undefined;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      json = true;
    } else if (argument === "--provider") {
      provider = argv[index + 1];
      index += 1;
    } else if (argument.startsWith("-")) {
      unknown.push(argument);
    } else if (skill === undefined) {
      skill = argument;
    } else {
      unknown.push(argument);
    }
  }

  if (unknown.length > 0) {
    return `Argumento desconhecido: ${unknown.join(" ")}`;
  }
  if (skill === undefined) {
    return "Falta a skill";
  }
  if (provider === undefined) {
    return `Falta --provider (conhecidos: ${PROVIDERS.join(", ")})`;
  }
  if (!isProvider(provider)) {
    return `Provider desconhecido: ${provider} (conhecidos: ${PROVIDERS.join(", ")})`;
  }
  return { skill, provider, json };
}

interface ContextArguments {
  providers: Provider[];
  json: boolean;
}

/** Mostra o conjunto efetivo de cada provider; não escreve nada no disco. */
async function showContext(argv: string[], context: CliContext): Promise<number> {
  const parsed = parseContextArguments(argv);
  if (typeof parsed === "string") {
    context.stderr(`${parsed}\n${USAGE}\n`);
    return 1;
  }

  let report: ContextReport;
  try {
    report = readContext(context.cwd, parsed.providers);
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  context.stdout(
    parsed.json ? `${JSON.stringify(report, null, 2)}\n` : renderContext(report),
  );
  return 0;
}

function parseContextArguments(argv: string[]): ContextArguments | string {
  const unknown: string[] = [];
  const requested: string[] = [];
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      json = true;
    } else if (argument === "--provider") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        return `Falta o valor de --provider (conhecidos: ${PROVIDERS.join(", ")})`;
      }
      requested.push(value);
      index += 1;
    } else {
      unknown.push(argument);
    }
  }

  if (unknown.length > 0) {
    return `Argumento desconhecido: ${unknown.join(" ")}`;
  }
  for (const name of requested) {
    if (!isProvider(name)) {
      return `Provider desconhecido: ${name} (conhecidos: ${PROVIDERS.join(", ")})`;
    }
  }
  const providers =
    requested.length === 0
      ? [...PROVIDERS]
      : PROVIDERS.filter((provider) => requested.includes(provider));
  return { providers, json };
}

interface SyncArguments {
  dryRun: boolean;
  json: boolean;
}

/** Materializa `.claude/skills` a partir da distribuição declarada. */
async function sync(argv: string[], context: CliContext): Promise<number> {
  const parsed = parseSyncArguments(argv);
  if (typeof parsed === "string") {
    context.stderr(`${parsed}\n${USAGE}\n`);
    return 1;
  }

  let report: SyncReport;
  try {
    report = syncClaudeSkills(context.cwd, { dryRun: parsed.dryRun });
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  context.stdout(parsed.json ? `${JSON.stringify(report, null, 2)}\n` : renderSync(report));
  return report.conflicts.length > 0 ? 1 : 0;
}

function parseSyncArguments(argv: string[]): SyncArguments | string {
  const unknown = argv.filter((arg) => arg !== "--dry-run" && arg !== "--json");
  if (unknown.length > 0) {
    return `Argumento desconhecido: ${unknown.join(" ")}`;
  }
  return { dryRun: argv.includes("--dry-run"), json: argv.includes("--json") };
}

function renderSync(report: SyncReport): string {
  const counts = [
    plural(report.created.length, report.dryRun ? "criaria" : "criado", report.dryRun ? "criariam" : "criados"),
    plural(report.removed.length, report.dryRun ? "removeria" : "removido", report.dryRun ? "removeriam" : "removidos"),
    plural(report.unchanged.length, "inalterado", "inalterados"),
  ];
  if (report.preserved.length > 0) {
    counts.push(plural(report.preserved.length, "preservado", "preservados"));
  }
  if (report.conflicts.length > 0) {
    counts.push(plural(report.conflicts.length, "conflito", "conflitos"));
  }

  const lines = [
    `${report.directory}: ${counts.join(", ")}${report.dryRun ? " — simulação, nada foi escrito" : ""}`,
  ];
  const action = (label: string, name: string, detail: string) => {
    lines.push(`  ${label.padEnd(10)}  ${name}  ${detail}`);
  };
  for (const name of report.created) {
    action(report.dryRun ? "criaria" : "criado", name, `-> ${linkTarget(name)}`);
  }
  for (const name of report.removed) {
    action(report.dryRun ? "removeria" : "removido", name, "link criado pelo sync");
  }
  for (const item of report.preserved) {
    action("preservado", item.name, item.detail);
  }
  for (const item of report.conflicts) {
    action("conflito", item.name, item.detail);
  }

  return `${lines.join("\n")}\n`;
}

function renderContext(report: ContextReport): string {
  const lines = [
    `Escopo: este repositório (${report.root})`,
    `Inclui: ${report.scope.included.join(", ")}`,
    `Fora do relatório: ${report.scope.excluded.join(", ")}`,
  ];

  for (const entry of report.providers) {
    lines.push("", providerHeadline(entry));
    const skills: ContextSkill[] = [...entry.visible, ...entry.hidden];
    const width = Math.max(0, ...skills.map((skill) => skill.name.length));
    for (const skill of skills) {
      const status = skill.reasons.length === 0 ? "visível" : "oculta ";
      const reasons = skill.reasons
        .map((reason: ContextReason) => `${reason.code}: ${reason.detail}`)
        .join("; ");
      lines.push(
        `  ${skill.name.padEnd(width)}  ${status}  ${reasons ? `${reasons}  ` : ""}${skill.origin}`,
      );
    }
    for (const note of entry.notes) {
      lines.push(`  nota: ${note}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function providerHeadline(entry: ProviderContext): string {
  return `${entry.provider}: ${plural(entry.visible.length, "visível", "visíveis")}, ${plural(entry.hidden.length, "oculta", "ocultas")}`;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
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
