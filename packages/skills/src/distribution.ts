import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type JsonMemberText,
  type JsonObjectText,
  lineIndent,
  memberOf,
  parseJsonText,
} from "./json-text";
import { isMissingFile, reason } from "./util";

/**
 * A distribuição declarada das skills: `.agents/skills.distribution.json`, versão 1.
 *
 * O arquivo tem duas metades e uma precedência única:
 * - `defaults` é o que cada provider carrega por padrão (hoje todos ligados, que é
 *   como o repositório está sem o arquivo);
 * - `assignments` guarda só a **exceção** de uma skill num provider, indexada por
 *   skill e depois por provider;
 * - a exceção vence o padrão: `effective(skill, provider) = assignments[skill]?.[provider]
 *   ?? defaults[provider]`. Por isso um `enable` que devolve a skill ao padrão apaga a
 *   exceção em vez de gravar um `true` redundante.
 *
 * O arquivo é versionado de propósito: mudar quem carrega o quê é uma edição revisável
 * num PR, não um estado escondido no disco de quem rodou o comando.
 */
export const DISTRIBUTION_FILE = ".agents/skills.distribution.json";
export const DISTRIBUTION_VERSION = 1;

/** Os providers que este repositório atende hoje, em ordem estável. */
export const PROVIDERS = ["claude", "codex", "pi"] as const;
export type Provider = (typeof PROVIDERS)[number];

/**
 * Os providers a que a distribuição declarada se aplica: só eles têm o que materializar
 * ou filtrar — o `claude` em `.claude/skills`, o `pi` em `.pi/settings.json`. O Codex lê
 * `.agents/skills` direto, sem materialização e sem filtro: carrega todas as skills
 * canônicas, então não existe decisão por skill a declarar para ele.
 */
export const DISTRIBUTION_PROVIDERS: readonly Provider[] = ["claude", "pi"];

/** O padrão documentado de cada provider, usado quando o arquivo não diz nada. */
export const PROVIDER_DEFAULTS: Readonly<Record<Provider, boolean>> = {
  claude: true,
  codex: true,
  pi: true,
};

/** A frase que o próprio arquivo carrega para explicar o contrato a quem o abre. */
export const CONTRACT_COMMENT =
  "Distribuição declarada das skills (ADR 0038). `defaults` é o que cada provider carrega por padrão; `assignments` guarda só a exceção de uma skill num provider e a exceção vence o padrão. Gerado por `pnpm skills enable|disable`.";

export interface Distribution {
  version: number;
  comment: string;
  /** O padrão de cada provider; sempre com uma entrada por provider conhecido. */
  defaults: Record<string, boolean>;
  /** `assignments[skill][provider] = false` desliga aquela skill naquele provider. */
  assignments: Record<string, Record<string, boolean>>;
  /** Chaves de topo que não são nossas, preservadas para não sumirem numa gravação. */
  extra: Record<string, unknown>;
}

export function isProvider(value: string): value is Provider {
  return (PROVIDERS as readonly string[]).includes(value);
}

/** Se a distribuição declarada vale para este provider (ver `DISTRIBUTION_PROVIDERS`). */
export function acceptsDistribution(provider: string): boolean {
  return (DISTRIBUTION_PROVIDERS as readonly string[]).includes(provider);
}

export function emptyDistribution(): Distribution {
  return {
    version: DISTRIBUTION_VERSION,
    comment: CONTRACT_COMMENT,
    defaults: { ...PROVIDER_DEFAULTS },
    assignments: {},
    extra: {},
  };
}

/** Lê o contrato do checkout; arquivo ausente vale o padrão documentado. */
export function readDistribution(cwd: string): Distribution {
  let text: string;
  try {
    text = readFileSync(join(cwd, DISTRIBUTION_FILE), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return emptyDistribution();
    }
    throw new Error(`Não consegui ler ${DISTRIBUTION_FILE}: ${reason(error)}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`${DISTRIBUTION_FILE} não é JSON válido: ${reason(error)}`);
  }

  return parseDistribution(raw);
}

/** O estado efetivo de uma skill num provider, já com a precedência aplicada. */
export function effective(distribution: Distribution, skill: string, provider: string): boolean {
  const assigned = distribution.assignments[skill]?.[provider];
  return assigned ?? distribution.defaults[provider] ?? false;
}

export interface Decision {
  skill: string;
  provider: string;
  enabled: boolean;
}

/**
 * Grava a decisão no contrato: a exceção quando ela difere do padrão, e nada quando
 * ela é o próprio padrão (aí a exceção anterior some). Devolve o contrato novo e se
 * alguma coisa mudou, para o CLI não escrever arquivo à toa.
 */
export function decide(
  distribution: Distribution,
  decision: Decision,
): { distribution: Distribution; changed: boolean } {
  const defaults = distribution.defaults[decision.provider] ?? false;
  const assignments: Record<string, Record<string, boolean>> = {};
  for (const [skill, providers] of Object.entries(distribution.assignments)) {
    assignments[skill] = { ...providers };
  }

  const skillAssignments = assignments[decision.skill] ?? {};
  const before = JSON.stringify(distribution.assignments);
  if (decision.enabled === defaults) {
    delete skillAssignments[decision.provider];
  } else {
    skillAssignments[decision.provider] = decision.enabled;
  }
  if (Object.keys(skillAssignments).length === 0) {
    delete assignments[decision.skill];
  } else {
    assignments[decision.skill] = skillAssignments;
  }

  const next: Distribution = { ...distribution, assignments };
  return { distribution: next, changed: JSON.stringify(assignments) !== before };
}

/**
 * Escreve o contrato. Arquivo ausente nasce no formato documentado (dois espaços, ordem
 * fixa de chaves, `\n` no fim); arquivo que já existe e é JSON válido é editado **no
 * lugar**: só os valores de `defaults` e `assignments` são trocados, e indentação, ordem
 * das chaves, `$comment` e chaves extras ficam byte a byte como estavam.
 */
export function writeDistribution(cwd: string, distribution: Distribution): void {
  const path = join(cwd, DISTRIBUTION_FILE);
  const existing = readTextOrNull(path);
  writeFileSync(
    path,
    existing === null ? serializeDistribution(distribution) : rewriteDistribution(existing, distribution),
  );
}

export function serializeDistribution(distribution: Distribution): string {
  const document: Record<string, unknown> = {
    version: distribution.version,
    $comment: distribution.comment,
    defaults: sortKeys(distribution.defaults),
    assignments: sortNested(distribution.assignments),
  };
  for (const key of Object.keys(distribution.extra).sort()) {
    document[key] = distribution.extra[key];
  }
  return `${JSON.stringify(document, null, 2)}\n`;
}

function readTextOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * O arquivo existente com as duas metades reescritas. Cada metade é recortada da posição
 * que o `json-text` encontrou, uma de cada vez (a troca anterior desloca os offsets da
 * seguinte); a indentação do arquivo é a mesma, deduzida do primeiro membro.
 */
function rewriteDistribution(text: string, distribution: Distribution): string {
  const values: Record<string, Record<string, unknown>> = {
    defaults: sortKeys(distribution.defaults),
    assignments: sortNested(distribution.assignments),
  };

  let next = text;
  for (const [key, value] of Object.entries(values)) {
    const root = parseJsonText(next);
    if (root.kind !== "object") {
      return serializeDistribution(distribution);
    }
    next = withMember(next, root, key, value);
  }
  return next;
}

/** O texto com o membro `key` trocado no lugar, ou acrescentado depois do último. */
function withMember(
  text: string,
  root: JsonObjectText,
  key: string,
  value: Record<string, unknown>,
): string {
  const memberIndent = memberIndentOf(text, root);
  const unit = memberIndent === "" ? "  " : memberIndent;
  const rendered = renderValue(value, memberIndent, unit);
  const member: JsonMemberText | null = memberOf(root, key);

  if (member !== null) {
    return `${text.slice(0, member.value.start)}${rendered}${text.slice(member.value.end)}`;
  }

  const last = root.members[root.members.length - 1];
  if (last === undefined) {
    const closingIndent = lineIndent(text, root.end - 1);
    return `${text.slice(0, root.start + 1)}\n${memberIndent}${JSON.stringify(key)}: ${rendered}\n${closingIndent}${text.slice(root.end - 1)}`;
  }
  return `${text.slice(0, last.value.end)},\n${memberIndent}${JSON.stringify(key)}: ${rendered}${text.slice(last.value.end)}`;
}

/** A indentação dos membros do objeto: a do primeiro, ou dois espaços num arquivo de uma linha. */
function memberIndentOf(text: string, root: JsonObjectText): string {
  const first = root.members[0];
  if (first === undefined) {
    return "  ";
  }
  return lineIndent(text, first.keyStart) || "  ";
}

/** Um valor JSON com a indentação do arquivo, para ocupar o lugar do valor antigo. */
function renderValue(value: unknown, indent: string, unit: string): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => renderValue(item, `${indent}${unit}`, unit)).join(", ")}]`;
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value) ?? "null";
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    return "{}";
  }
  const inner = `${indent}${unit}`;
  const members = entries.map(
    ([key, child]) => `${inner}${JSON.stringify(key)}: ${renderValue(child, inner, unit)}`,
  );
  return `{\n${members.join(",\n")}\n${indent}}`;
}

function parseDistribution(raw: unknown): Distribution {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${DISTRIBUTION_FILE} precisa ser um objeto JSON`);
  }
  const document = raw as Record<string, unknown>;

  if (document.version !== DISTRIBUTION_VERSION) {
    throw new Error(
      `${DISTRIBUTION_FILE} está na versão ${JSON.stringify(document.version)}; esta ferramenta fala a versão ${DISTRIBUTION_VERSION}`,
    );
  }

  const defaults: Record<string, boolean> = { ...PROVIDER_DEFAULTS };
  for (const [provider, value] of Object.entries(booleanRecord(document.defaults, "defaults"))) {
    defaults[provider] = value;
  }

  const assignments: Record<string, Record<string, boolean>> = {};
  const rawAssignments = document.assignments ?? {};
  if (typeof rawAssignments !== "object" || rawAssignments === null || Array.isArray(rawAssignments)) {
    throw new Error(`${DISTRIBUTION_FILE}: "assignments" precisa ser um objeto`);
  }
  for (const [skill, providers] of Object.entries(rawAssignments as Record<string, unknown>)) {
    assignments[skill] = booleanRecord(providers, `assignments.${skill}`);
  }

  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document)) {
    if (!["version", "$comment", "defaults", "assignments"].includes(key)) {
      extra[key] = value;
    }
  }

  return {
    version: DISTRIBUTION_VERSION,
    comment: typeof document.$comment === "string" ? document.$comment : CONTRACT_COMMENT,
    defaults,
    assignments,
    extra,
  };
}

function booleanRecord(raw: unknown, field: string): Record<string, boolean> {
  if (raw === undefined) {
    return {};
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${DISTRIBUTION_FILE}: "${field}" precisa ser um objeto de booleanos`);
  }
  const record: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "boolean") {
      throw new Error(`${DISTRIBUTION_FILE}: "${field}.${key}" precisa ser booleano`);
    }
    record[key] = value;
  }
  return record;
}

function sortKeys(record: Record<string, boolean>): Record<string, boolean> {
  const sorted: Record<string, boolean> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = record[key];
  }
  return sorted;
}

function sortNested(
  record: Record<string, Record<string, boolean>>,
): Record<string, Record<string, boolean>> {
  const sorted: Record<string, Record<string, boolean>> = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = sortKeys(record[key]);
  }
  return sorted;
}
