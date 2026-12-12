import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type ContextReason,
  type ContextReport,
  type ContextSkill,
  type ProviderContext,
  readContext,
} from "./context";
import {
  acceptsDistribution,
  DISTRIBUTION_FILE,
  DISTRIBUTION_PROVIDERS,
  DISTRIBUTION_VERSION,
  type Distribution,
  decide,
  effective,
  isProvider,
  PROVIDERS,
  type Provider,
  readDistribution,
  writeDistribution,
} from "./distribution";
import { type DoctorReport, FINDING_SCOPES, readDoctorReport } from "./doctor";
import { readInventory, SKILLS_DIRECTORY, type SkillEntry } from "./inventory";
import { linkTarget, type SyncReport, syncSkills } from "./sync";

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
  "     pnpm skills enable <skill> --provider <claude|pi> [--json]",
  "     pnpm skills disable <skill> --provider <claude|pi> [--json]",
  "     pnpm skills context [--provider <provider>] [--json]",
  "     pnpm skills sync [--dry-run] [--json]",
  "     pnpm skills doctor [--check] [--json]",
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

  if (command === "doctor") {
    return diagnose(rest, context);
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
  if (!acceptsDistribution(provider)) {
    return `${provider} carrega todas as skills canônicas de ${SKILLS_DIRECTORY}: não há distribuição a declarar para ele (providers que aplicam a distribuição: ${DISTRIBUTION_PROVIDERS.join(", ")})`;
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

interface DoctorArguments {
  check: boolean;
  json: boolean;
}

/**
 * Diagnostica o checkout sem corrigir nada. Sem `--check` o relatório é informativo e o
 * código de saída é `0`; com `--check` qualquer achado devolve `1`, que é o modo do
 * pipeline. Nada é escrito no disco em nenhum dos casos.
 */
async function diagnose(argv: string[], context: CliContext): Promise<number> {
  const parsed = parseDoctorArguments(argv);
  if (typeof parsed === "string") {
    context.stderr(`${parsed}\n${USAGE}\n`);
    return 1;
  }

  let report: DoctorReport;
  try {
    report = readDoctorReport(context.cwd, { check: parsed.check });
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  context.stdout(parsed.json ? `${JSON.stringify(report, null, 2)}\n` : renderDoctor(report));
  return parsed.check && !report.ok ? 1 : 0;
}

function parseDoctorArguments(argv: string[]): DoctorArguments | string {
  const unknown = argv.filter((arg) => arg !== "--check" && arg !== "--json");
  if (unknown.length > 0) {
    return `Argumento desconhecido: ${unknown.join(" ")}`;
  }
  return { check: argv.includes("--check"), json: argv.includes("--json") };
}

interface SyncArguments {
  dryRun: boolean;
  json: boolean;
}

/** Materializa a distribuição declarada: `.claude/skills` e os padrões do Pi. */
async function sync(argv: string[], context: CliContext): Promise<number> {
  const parsed = parseSyncArguments(argv);
  if (typeof parsed === "string") {
    context.stderr(`${parsed}\n${USAGE}\n`);
    return 1;
  }

  let report: SyncReport;
  try {
    report = syncSkills(context.cwd, { dryRun: parsed.dryRun });
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }

  context.stdout(parsed.json ? `${JSON.stringify(report, null, 2)}\n` : renderSync(report));
  return report.claude.conflicts.length + report.pi.conflicts.length > 0 ? 1 : 0;
}

function parseSyncArguments(argv: string[]): SyncArguments | string {
  const unknown = argv.filter((arg) => arg !== "--dry-run" && arg !== "--json");
  if (unknown.length > 0) {
    return `Argumento desconhecido: ${unknown.join(" ")}`;
  }
  return { dryRun: argv.includes("--dry-run"), json: argv.includes("--json") };
}

function renderSync(report: SyncReport): string {
  return [...renderClaudeBlock(report), ...renderPiBlock(report)].join("\n").concat("\n");
}

function renderClaudeBlock(report: SyncReport): string[] {
  const claude = report.claude;
  const counts = [
    plural(claude.created.length, !report.applied ? "criaria" : "criado", !report.applied ? "criariam" : "criados"),
    plural(claude.removed.length, !report.applied ? "removeria" : "removido", !report.applied ? "removeriam" : "removidos"),
    plural(claude.unchanged.length, "inalterado", "inalterados"),
  ];
  if (claude.preserved.length > 0) {
    counts.push(plural(claude.preserved.length, "preservado", "preservados"));
  }
  if (claude.conflicts.length > 0) {
    counts.push(plural(claude.conflicts.length, "conflito", "conflitos"));
  }

  const lines = [
    `${claude.directory}: ${counts.join(", ")}${simulation(report)}`,
  ];
  const action = (label: string, name: string, detail: string) => {
    lines.push(`  ${label.padEnd(10)}  ${name}  ${detail}`);
  };
  for (const name of claude.created) {
    action(!report.applied ? "criaria" : "criado", name, `-> ${linkTarget(name)}`);
  }
  for (const name of claude.removed) {
    action(!report.applied ? "removeria" : "removido", name, "link criado pelo sync");
  }
  for (const item of claude.preserved) {
    action("preservado", item.name, item.detail);
  }
  for (const item of claude.conflicts) {
    action("conflito", item.name, item.detail);
  }
  return lines;
}

/**
 * O bloco do Pi: cabeçalho com as contagens e uma linha por padrão que mudou. Os padrões
 * preservados aparecem um por linha quando são overrides (`!`, `+`, `-`, os que podem
 * esconder ou reativar uma skill); caminhos simples ficam no `--json`, onde há espaço.
 */
function renderPiBlock(report: SyncReport): string[] {
  const pi = report.pi;
  const counts = [
    plural(pi.added.length, !report.applied ? "desligaria" : "desligada", !report.applied ? "desligariam" : "desligadas"),
    plural(pi.removed.length, !report.applied ? "religaria" : "religada", !report.applied ? "religariam" : "religadas"),
    plural(pi.unchanged.length, "inalterada", "inalteradas"),
  ];
  if (pi.preserved.length > 0) {
    counts.push(plural(pi.preserved.length, "preservado", "preservados"));
  }
  if (pi.conflicts.length > 0) {
    counts.push(plural(pi.conflicts.length, "conflito", "conflitos"));
  }

  const lines = [`${pi.settings}: ${counts.join(", ")}${simulation(report)}`];
  const action = (label: string, name: string, detail: string) => {
    lines.push(`  ${label.padEnd(10)}  ${name}  ${detail}`);
  };
  for (const pattern of pi.added) {
    action(!report.applied ? "desligaria" : "desligada", pattern.slice(1), pattern);
  }
  for (const pattern of pi.removed) {
    action(!report.applied ? "religaria" : "religada", pattern.slice(1), pattern);
  }
  for (const pattern of pi.preserved) {
    if (/^[!+-]/.test(pattern)) {
      lines.push(`  ${"preservado".padEnd(10)}  ${pattern}`);
    }
  }
  for (const item of pi.conflicts) {
    action("conflito", item.name, item.detail);
  }
  for (const note of pi.notes) {
    lines.push(`  nota: ${note}`);
  }
  return lines;
}

function simulation(report: SyncReport): string {
  if (report.dryRun) {
    return " — simulação, nada foi escrito";
  }
  return report.applied ? "" : " — nada foi escrito: há conflitos";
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

/**
 * O headline de cada provider. Para quem materializa arquivo, ele responde pelo **disco**:
 * dizer "54 visíveis" num clone onde o Claude carrega 0 é uma resposta errada. Para os
 * outros (que leem `.agents/skills` direto, sem materialização), o conjunto efetivo é o disco.
 */
function providerHeadline(entry: ProviderContext): string {
  const hidden = plural(entry.hidden.length, "oculta", "ocultas");
  if (entry.materialization === null) {
    return `${entry.provider}: ${plural(entry.visible.length, "visível", "visíveis")}, ${hidden}`;
  }
  const { materialized, declared } = entry.materialization;
  return `${entry.provider}: ${plural(materialized, "materializada", "materializadas")} de ${plural(declared, "declarada", "declaradas")}, ${hidden}`;
}

function renderDoctor(report: DoctorReport): string {
  if (report.findings.length === 0) {
    return "Nenhum achado: skills, distribuição (claude, pi) e catálogos (mcp, plugins) coerentes\n";
  }

  const counts = FINDING_SCOPES.filter((scope) => report.counts[scope] > 0).map(
    (scope) => `${report.counts[scope]} ${scope}`,
  );
  const lines = [`${plural(report.findings.length, "achado", "achados")} (${counts.join(", ")})`];
  const width = Math.max(...report.findings.map((finding) => finding.code.length));
  for (const finding of report.findings) {
    lines.push(`  ${finding.code.padEnd(width)}  ${finding.target}  ${finding.detail}`);
  }
  if (report.findings.some((finding) => finding.code.includes("drift"))) {
    lines.push(
      "  nota: o doctor só diagnostica; `pnpm skills sync` corrige o que está declarado e não materializado.",
    );
  }
  return `${lines.join("\n")}\n`;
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
