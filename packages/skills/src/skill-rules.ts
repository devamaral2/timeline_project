import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "./doctor";
import {
  discoveredSkillNames,
  METADATA_FILE,
  readInventory,
  SKILL_FILE,
  SKILLS_DIRECTORY,
  type SkillEntry,
  type SkillProblem,
} from "./inventory";
import { isText, lstatOrNull } from "./util";
import { isYamlObject, parseYamlLite } from "./yaml-lite";

/**
 * As regras de validação de uma skill canônica — as mesmas que o script de validação do
 * repositório aplica (`.agents/scripts/validate.sh`). Elas vivem aqui, e não no script,
 * para existir uma fonte única: o `doctor` as aplica e o pipeline do #344 delega nelas,
 * em vez de reimplementá-las.
 *
 * O que dá para saber pelo inventário (frontmatter, nome, presença do metadado) vem
 * dele: `inventory.ts` é quem lê `SKILL.md`. As regras que só o validador tinha — nome
 * do diretório, links simbólicos, conteúdo de `agents/openai.yaml` — ficam neste módulo.
 */
const DIRECTORY_NAME = /^[\p{L}\p{N}-]+$/u;
const SHORT_DESCRIPTION = { min: 25, max: 64 } as const;

export function readSkillFindings(cwd: string): Finding[] {
  const skillsRoot = join(cwd, SKILLS_DIRECTORY);
  const findings: Finding[] = [];
  const root = lstatOrNull(skillsRoot);

  if (root?.isSymbolicLink() === true) {
    findings.push({
      scope: "skill",
      code: "skill-raiz-nao-canonica",
      target: SKILLS_DIRECTORY,
      detail: `${SKILLS_DIRECTORY} não é um diretório real: é um link simbólico`,
    });
  }

  const inventory = readInventory(cwd);
  if (inventory.length === 0) {
    findings.push({
      scope: "skill",
      code: "skill-vazio",
      target: SKILLS_DIRECTORY,
      detail: `nenhuma skill em ${SKILLS_DIRECTORY}`,
    });
  }

  for (const name of symlinkedSkills(skillsRoot)) {
    findings.push({
      scope: "skill",
      code: "skill-symlink",
      target: name,
      detail: "o diretório da skill é um link simbólico",
    });
  }

  // O Pi descobre `.pi/skills` antes de `.agents/skills`: no empate de nome o segundo é
  // ignorado. Um caminho local inválido vira achado, sem cancelar os outros diagnósticos.
  let projectSkills: Set<string>;
  try {
    projectSkills = new Set(discoveredSkillNames(join(cwd, ".pi", "skills")));
  } catch {
    findings.push({
      scope: "skill",
      code: "skill-provider-invalido",
      target: ".pi/skills",
      detail: ".pi/skills existe, mas não pôde ser lido como diretório",
    });
    projectSkills = new Set();
  }
  for (const entry of inventory) {
    if (projectSkills.has(entry.name)) {
      findings.push({
        scope: "skill",
        code: "skill-colisao",
        target: entry.name,
        detail: `o nome também existe em .pi/skills/${entry.name}, que o Pi descobre antes de ${SKILLS_DIRECTORY}`,
      });
    }
    findings.push(...entryFindings(cwd, entry));
  }
  return findings;
}

/**
 * Os diretórios de `.agents/skills` que são links. O inventário os ignora (uma entrada
 * de diretório simbólico não é `isDirectory()`), e ignorar em silêncio é justamente o
 * que o validador proíbe.
 */
function symlinkedSkills(skillsRoot: string): string[] {
  try {
    return readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isSymbolicLink() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

function entryFindings(cwd: string, entry: SkillEntry): Finding[] {
  const directory = join(cwd, SKILLS_DIRECTORY, entry.name);
  const findings: Finding[] = entry.problems.map((problem) => problemFinding(entry.name, problem));

  if (!DIRECTORY_NAME.test(entry.name) || entry.name !== entry.name.toLowerCase()) {
    findings.push({
      scope: "skill",
      code: "skill-nome-invalido",
      target: entry.name,
      detail: "o diretório precisa ser minúsculo e usar só letras, números e hífen",
    });
  }

  const skillFile = lstatOrNull(join(directory, SKILL_FILE));
  if (skillFile?.isSymbolicLink() === true) {
    findings.push({
      scope: "skill",
      code: "skill-symlink",
      target: entry.name,
      detail: `${SKILL_FILE} é um link simbólico`,
    });
  }

  const metadata = join(directory, METADATA_FILE);
  // O metadado ausente já vem de `problemFinding` quando o inventário o viu (o caso sem
  // `SKILL.md` não passa por lá: o inventário nem chega a olhar o metadado, e a falta
  // continua sendo um achado).
  if (!entry.problems.includes("metadata-missing")) {
    if (lstatOrNull(metadata) === null) {
      findings.push(problemFinding(entry.name, "metadata-missing"));
    } else {
      findings.push(...metadataFindings(entry.name, metadata));
    }
  }
  return findings;
}

function problemFinding(name: string, problem: SkillProblem): Finding {
  const table: Record<SkillProblem, { code: string; detail: string }> = {
    "skill-md-missing": { code: "skill-md-ausente", detail: `falta ${SKILL_FILE}` },
    "frontmatter-missing": {
      code: "skill-frontmatter-ausente",
      detail: `${SKILL_FILE} não começa com um bloco de frontmatter (---)`,
    },
    "frontmatter-malformed": {
      code: "skill-frontmatter-invalido",
      detail: "frontmatter sem name/description ou bloco não fechado",
    },
    "name-mismatch": {
      code: "skill-nome-divergente",
      detail: "frontmatter.name não é o nome do diretório",
    },
    "metadata-missing": {
      code: "skill-metadado-ausente",
      detail: `falta ${METADATA_FILE}`,
    },
  };
  const { code, detail } = table[problem];
  return { scope: "skill", code, target: name, detail };
}

/** O contrato de `agents/openai.yaml`, conferido campo a campo como o validador confere. */
function metadataFindings(name: string, path: string): Finding[] {
  const finding = (detail: string): Finding => ({
    scope: "skill",
    code: "skill-metadado-invalido",
    target: name,
    detail,
  });

  const stats = lstatOrNull(path);
  if (stats === null || !stats.isFile()) {
    return [finding(`${METADATA_FILE} não é um arquivo`)];
  }

  let parsed: ReturnType<typeof parseYamlLite>;
  try {
    parsed = parseYamlLite(readFileSync(path, "utf8"));
  } catch {
    return [finding(`${METADATA_FILE} não é YAML válido`)];
  }
  if (!isYamlObject(parsed)) {
    return [finding(`${METADATA_FILE} não é YAML válido`)];
  }

  const findings: Finding[] = [];
  const metadata = parsed.interface;
  if (!isYamlObject(metadata)) {
    return [finding(`falta interface em ${METADATA_FILE}`)];
  }

  if (!isText(metadata.display_name)) {
    findings.push(finding(`falta interface.display_name em ${METADATA_FILE}`));
  }

  const shortDescription = typeof metadata.short_description === "string" ? metadata.short_description : "";
  if (shortDescription.length < SHORT_DESCRIPTION.min || shortDescription.length > SHORT_DESCRIPTION.max) {
    findings.push(
      finding(
        `interface.short_description precisa ter de ${SHORT_DESCRIPTION.min} a ${SHORT_DESCRIPTION.max} caracteres em ${METADATA_FILE} (tem ${shortDescription.length})`,
      ),
    );
  }

  const defaultPrompt = typeof metadata.default_prompt === "string" ? metadata.default_prompt : "";
  if (!defaultPrompt.includes(`$${name}`)) {
    findings.push(finding(`interface.default_prompt precisa citar $${name} em ${METADATA_FILE}`));
  }
  return findings;
}

