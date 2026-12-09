import { readCatalogFindings } from "./catalogs";
import { type Distribution, DISTRIBUTION_FILE, readDistribution } from "./distribution";
import { readDriftFindings } from "./drift";
import { readSkillFindings } from "./skill-rules";

/**
 * O `doctor`: responde "está tudo coerente?" sem corrigir nada. Ele só lê o checkout —
 * skills canônicas, distribuição declarada, o que cada provider tem materializado e os
 * catálogos compartilhados (MCP e plugins) — e devolve uma lista de achados com código
 * estável, alvo e uma frase acionável.
 *
 * Quem corrige é o `sync` (links do Claude e padrões do Pi); quem não pode ser corrigido
 * por ninguém é o que o próprio repositório declara errado (skill sem metadado, catálogo
 * com credencial literal): o achado diz onde olhar.
 */
export const DOCTOR_VERSION = 1;

/** As áreas em que um achado pode cair, na ordem em que o relatório as apresenta. */
export const FINDING_SCOPES = ["skill", "claude", "pi", "mcp", "plugins"] as const;
export type FindingScope = (typeof FINDING_SCOPES)[number];

export interface Finding {
  scope: FindingScope;
  /** Código estável (kebab-case): é o que o pipeline consome e o que os testes citam. */
  code: string;
  /** O que está errado: nome da skill, caminho do catálogo, arquivo. */
  target: string;
  /** A explicação legível. Nunca carrega valor de credencial. */
  detail: string;
}

export interface DoctorReport {
  version: number;
  /** O checkout que o relatório leu; tudo abaixo dele é relativo. */
  root: string;
  /** Se o relatório foi pedido em modo de checagem (o que muda o código de saída). */
  check: boolean;
  /** `true` quando não há nenhum achado. */
  ok: boolean;
  counts: Record<FindingScope, number>;
  findings: Finding[];
}

export function readDoctorReport(
  cwd: string,
  options: { check?: boolean } = {},
): DoctorReport {
  // As skills primeiro: fora da raiz do repositório o `doctor` falha como os outros
  // comandos, em vez de inventar um relatório vazio.
  const skills = readSkillFindings(cwd);
  const contract = readContract(cwd);
  const findings = sortFindings([
    ...skills,
    ...(contract.finding === null ? [] : [contract.finding]),
    ...readDriftFindings(cwd, contract.distribution),
    ...readCatalogFindings(cwd),
  ]);
  const counts = Object.fromEntries(
    FINDING_SCOPES.map((scope) => [scope, findings.filter((finding) => finding.scope === scope).length]),
  ) as Record<FindingScope, number>;

  return {
    version: DOCTOR_VERSION,
    root: cwd,
    check: options.check ?? false,
    ok: findings.length === 0,
    counts,
    findings,
  };
}

/** A ordem do relatório: por área, depois por código, depois por alvo. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (left, right) =>
      FINDING_SCOPES.indexOf(left.scope) - FINDING_SCOPES.indexOf(right.scope) ||
      left.code.localeCompare(right.code) ||
      left.target.localeCompare(right.target),
  );
}

/**
 * O contrato de distribuição, lido uma vez. Um arquivo quebrado não derruba o relatório:
 * vira achado, e as comparações que dependem da declaração ficam de fora.
 */
function readContract(cwd: string): { distribution: Distribution | null; finding: Finding | null } {
  try {
    return { distribution: readDistribution(cwd), finding: null };
  } catch (error) {
    return {
      distribution: null,
      finding: {
        scope: "skill",
        code: "distribuicao-invalida",
        target: DISTRIBUTION_FILE,
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }
}
