/*
 * O texto de um arquivo de skill ou de agente, separado no cabeçalho `---` (YAML) e no corpo em markdown. Sem React nem
 * CSS, para o gerador de fixtures do mobile o importar (`domain/agentfile/AgentFileText.kt`).
 */
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const SUMMARY_LINE = /^([\w.-]+):(?:\s+(.*))?$/;
const DOUBLE_QUOTED = /^"(?:[^"\\]|\\.)*"$/;
const SINGLE_QUOTED = /^'(?:[^']|'')*'$/;

/** Uma linha do sumário: a chave e o valor, ou só a linha crua quando ela não abre com `chave:`. */
export interface SummaryLine {
  key: string | null;
  value: string | null;
  line: string;
}

/** As aspas em volta de um valor são do YAML, não do texto. */
function unquoted(value: string): string {
  if (DOUBLE_QUOTED.test(value)) return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  return SINGLE_QUOTED.test(value) ? value.slice(1, -1).replace(/''/g, "'") : value;
}

function summaryLine(line: string): SummaryLine {
  const split = SUMMARY_LINE.exec(line);
  if (!split?.[1]) return { key: null, value: null, line };
  return { key: split[1], value: split[2] === undefined ? null : unquoted(split[2]), line };
}

/** O cabeçalho `---` das skills e agentes vira o sumário do arquivo; sem ele, o texto todo é o corpo. */
export function splitFrontmatter(text: string): { summary: SummaryLine[]; body: string } {
  const match = FRONTMATTER.exec(text);
  if (!match) return { summary: [], body: text };
  const lines = (match[1] ?? "").split(/\r?\n/).filter((line) => line.trim() !== "");
  return { summary: lines.map(summaryLine), body: text.slice(match[0].length) };
}
