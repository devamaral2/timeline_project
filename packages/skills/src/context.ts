import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  DISTRIBUTION_FILE,
  DISTRIBUTION_PROVIDERS,
  type Distribution,
  effective,
  PROVIDERS,
  type Provider,
  readDistribution,
} from "./distribution";
import {
  discoveredSkillNames,
  pointsTo,
  readInventory,
  readSkillEntry,
  SKILLS_DIRECTORY,
  type SkillEntry,
} from "./inventory";
import { isEnabledByOverrides } from "./patterns";
import { PI_PROJECT_SETTINGS, type PiProjectSettings, readPiProjectSettings } from "./settings";
import { declaredSkills, SYNC_DIRECTORY } from "./sync";

/**
 * O contexto efetivo das skills por provider: o que cada um carrega neste checkout,
 * o que ficou de fora e por quê. Somente leitura, e sempre sobre **este** repositório:
 * os diretórios de usuário (`~/.agents/skills`, `~/.pi/agent/skills`, `~/.claude/skills`)
 * ficam de fora, e o relatório diz isso em vez de fingir que enxerga o contexto global.
 */
export const CONTEXT_VERSION = 1;

/** O que o relatório lê, sempre abaixo do diretório atual. */
export const CONTEXT_INCLUDED = [
  ".agents/skills",
  ".agents/skills.distribution.json",
  ".pi/settings.json",
  ".pi/skills",
  ".claude/skills",
] as const;

/** O que o relatório deliberadamente não olha (contexto do usuário, de outra origem). */
export const CONTEXT_EXCLUDED = [
  "~/.agents/skills",
  "~/.pi/agent/skills",
  "~/.claude/skills",
] as const;

/** Os motivos pelos quais uma skill fica fora do conjunto efetivo de um provider. */
export type ContextReasonCode =
  | "colisao"
  | "invalida"
  | "metadado-ausente"
  | "desligada"
  | "fora-de-sincronia";

/** A ordem canônica dos motivos, para a saída de um mesmo relatório ser sempre igual. */
const REASON_ORDER: ContextReasonCode[] = [
  "colisao",
  "invalida",
  "metadado-ausente",
  "desligada",
  "fora-de-sincronia",
];

export interface ContextReason {
  code: ContextReasonCode;
  /** A explicação legível: quem desligou, qual caminho venceu, o que está fora de sincronia. */
  detail: string;
}

export interface ContextSkill {
  name: string;
  /** Caminho que define esta entrada, sempre relativo ao diretório atual. */
  origin: string;
  /** Vazio quando a skill é visível; um item por motivo quando ela fica oculta. */
  reasons: ContextReason[];
}

export interface ProviderContext {
  provider: Provider;
  /** O que o provider carrega de fato, em ordem de nome. */
  visible: ContextSkill[];
  /** O que ficou de fora, com o motivo de cada uma. */
  hidden: ContextSkill[];
  /**
   * O que existe no disco do provider: o que a distribuição declara e o que está
   * materializado agora. `null` para quem não materializa arquivo (`codex` e `pi`).
   */
  materialization: Materialization | null;
  /** Limitações e decisões de escopo deste provider (ex.: o que esta versão não faz). */
  notes: string[];
}

/**
 * A metade do relatório que só existe para quem materializa arquivo: o `claude` escreve
 * links em `.claude/skills`. É o que deixa a divergência explícita — `visible` diz o que
 * o provider carregaria, `materialized` diz o que ele tem no disco neste checkout.
 */
export interface Materialization {
  directory: string;
  /** `false` quando o diretório não existe: nada foi materializado ainda. */
  exists: boolean;
  /** As skills que a distribuição declara a este provider (as que o `sync` escreveria). */
  declared: number;
  /** Quantas dessas estão no disco e apontam para a definição canônica. */
  materialized: number;
}

export interface ContextReport {
  version: number;
  /** O diretório do checkout que o relatório leu. */
  root: string;
  scope: { included: string[]; excluded: string[] };
  providers: ProviderContext[];
}

export function readContext(cwd: string, providers: readonly Provider[] = PROVIDERS): ContextReport {
  const inventory = readInventory(cwd);
  const distribution = readDistribution(cwd);
  const settings = readPiProjectSettings(cwd);

  return {
    version: CONTEXT_VERSION,
    root: cwd,
    scope: { included: [...CONTEXT_INCLUDED], excluded: [...CONTEXT_EXCLUDED] },
    providers: providers.map((provider) =>
      provider === "pi"
        ? piProviderContext(cwd, inventory, distribution, settings)
        : providerContext(provider, cwd, inventory, distribution),
    ),
  };
}

function providerContext(
  provider: Provider,
  cwd: string,
  inventory: SkillEntry[],
  distribution: Distribution,
): ProviderContext {
  const visible: ContextSkill[] = [];
  const hidden: ContextSkill[] = [];
  // O Claude só lê `.claude/skills`; o declarado vem da canônica, então o disco é
  // comparado com ele (sem corrigir: corrigir é o `sync`).
  const claudeSkillsDir =
    provider === "claude" ? existingDirectory(join(cwd, SYNC_DIRECTORY)) : null;
  const onDisk = claudeSkillsDir === null ? [] : discoveredSkillNames(claudeSkillsDir);

  for (const entry of inventory) {
    const reasons: ContextReason[] = [
      ...validityReasons(entry),
      ...distributionReasons(provider, entry.name, distribution),
    ];
    if (provider === "claude") {
      reasons.push(...syncReasons(cwd, entry.name, reasons.length === 0, claudeSkillsDir));
    }
    push(
      { visible, hidden },
      { name: entry.name, origin: entry.origin, reasons: sortReasons(reasons) },
    );
  }

  const canonical = new Set(inventory.map((entry) => entry.name));
  for (const name of onDisk) {
    if (canonical.has(name)) {
      continue;
    }
    hidden.push({
      name,
      origin: `.claude/skills/${name}/SKILL.md`,
      reasons: [{ code: "fora-de-sincronia", detail: "em .claude/skills, mas não é canônica" }],
    });
  }

  return {
    provider,
    visible: [...visible].sort(byName),
    hidden: [...hidden].sort(byName),
    materialization: provider === "claude" ? materializationOf(cwd, distribution) : null,
    notes: providerNotes(provider, claudeSkillsDir !== null),
  };
}

/** O que o Pi carrega do disco: filtros primeiro, colisão entre os candidatos aptos depois. */
function piProviderContext(
  cwd: string,
  inventory: SkillEntry[],
  distribution: Distribution,
  settings: PiProjectSettings | null,
): ProviderContext {
  const visible: ContextSkill[] = [];
  const hidden: ContextSkill[] = [];
  const patterns = settings?.skills ?? [];
  const project = discoveredSkillNames(join(cwd, ".pi", "skills")).map((name) =>
    readSkillEntry(cwd, ".pi/skills", name),
  );
  const candidates = [...project, ...inventory].map((entry) => ({
    entry,
    reasons: [
      ...validityReasons(entry),
      ...settingsReasons(cwd, entry, patterns),
    ],
  }));
  const collisions: string[] = [];

  for (const name of [...new Set(candidates.map((candidate) => candidate.entry.name))].sort()) {
    const copies = candidates.filter((candidate) => candidate.entry.name === name);
    const enabled = copies.filter((candidate) => candidate.reasons.length === 0);
    const winner = enabled[0];
    if (enabled.length > 1) {
      collisions.push(name);
    }
    for (const candidate of copies) {
      const reasons = [...candidate.reasons];
      if (winner !== undefined && candidate !== winner && reasons.length === 0) {
        reasons.push({
          code: "colisao",
          detail: `colisão de nome: vence ${winner.entry.origin}`,
        });
      }
      push(
        { visible, hidden },
        {
          name,
          origin: candidate.entry.origin,
          reasons: sortReasons(reasons),
        },
      );
    }
  }

  const notes = piNotes(settings, patterns, collisions);
  const pending = inventory
    .filter(
      (entry) =>
        !effective(distribution, entry.name, "pi") &&
        settingsReasons(cwd, entry, patterns).length === 0,
    )
    .map((entry) => entry.name);
  if (pending.length > 0) {
    notes.push(
      `a distribuição desliga ${pending.join(", ")} para o pi, mas o settings ainda não: rode \`pnpm skills sync\`; o contexto acima reflete o disco.`,
    );
  }

  return {
    provider: "pi",
    visible: visible.sort(byName),
    hidden: hidden.sort(byName),
    materialization: null,
    notes,
  };
}

/** O declarado contra o disco do Claude: quantas skills o `sync` escreveria e quantas estão lá. */
function materializationOf(cwd: string, distribution: Distribution): Materialization {
  const declared = declaredSkills(cwd, distribution);
  return {
    directory: SYNC_DIRECTORY,
    exists: existsSync(join(cwd, SYNC_DIRECTORY)),
    declared: declared.length,
    materialized: declared.filter((name) =>
      pointsTo(join(cwd, SYNC_DIRECTORY, name), join(cwd, SKILLS_DIRECTORY, name)),
    ).length,
  };
}

/**
 * A comparação do declarado com `.claude/skills`: nos dois sentidos, e sem corrigir
 * nada. Devolve no máximo um motivo, porque `fora-de-sincronia` é uma divergência
 * só por skill.
 */
function syncReasons(
  cwd: string,
  name: string,
  declared: boolean,
  skillsDir: string | null,
): ContextReason[] {
  const entry = skillsDir === null ? null : join(skillsDir, name);
  const present = entry !== null && existsSync(entry);

  if (!declared) {
    return present
      ? [
          {
            code: "fora-de-sincronia",
            detail: "em .claude/skills, mas fora do conjunto declarado",
          },
        ]
      : [];
  }
  if (!present) {
    return [
      {
        code: "fora-de-sincronia",
        detail: "declarada para o claude, mas ausente de .claude/skills",
      },
    ];
  }
  if (entry === null || !pointsTo(entry, join(cwd, ".agents", "skills", name))) {
    return [
      {
        code: "fora-de-sincronia",
        detail: `em .claude/skills, mas não aponta para .agents/skills/${name}`,
      },
    ];
  }
  return [];
}

/** O caminho quando ele é um diretório existente; `null` quando não existe. */
function existingDirectory(path: string): string | null {
  return existsSync(path) ? path : null;
}

function push(buckets: { visible: ContextSkill[]; hidden: ContextSkill[] }, skill: ContextSkill): void {
  (skill.reasons.length === 0 ? buckets.visible : buckets.hidden).push(skill);
}

function byName(left: ContextSkill, right: ContextSkill): number {
  return left.name.localeCompare(right.name) || left.origin.localeCompare(right.origin);
}

/** O que `.pi/settings.json` desligou, com caminhos relativos à base `.pi` do Pi. */
function settingsReasons(
  cwd: string,
  entry: SkillEntry,
  patterns: readonly string[],
): ContextReason[] {
  if (patterns.length === 0) {
    return [];
  }
  const directory = join(cwd, entry.origin, "..");
  const verdict = isEnabledByOverrides(
    { file: join(cwd, entry.origin), directory },
    patterns,
    join(cwd, ".pi"),
  );
  if (verdict.enabled) {
    return [];
  }
  return [
    {
      code: "desligada",
      detail: `desligada por padrão de ${PI_PROJECT_SETTINGS} ("${verdict.pattern}")`,
    },
  ];
}

/**
 * O Codex lê `.agents/skills` direto e não tem materialização; nesta versão a
 * distribuição declarada só desliga em `claude` e `pi`, e o relatório diz isso
 * em vez de fingir que filtrou.
 */
function distributionReasons(
  provider: Provider,
  name: string,
  distribution: Distribution,
): ContextReason[] {
  if (provider === "codex" || effective(distribution, name, provider)) {
    return [];
  }
  const layer =
    distribution.assignments[name]?.[provider] === undefined
      ? "pelo padrão da distribuição"
      : "pela distribuição";
  return [{ code: "desligada", detail: `desligada ${layer} (${DISTRIBUTION_FILE})` }];
}

function piNotes(
  settings: PiProjectSettings | null,
  patterns: readonly string[],
  collisions: readonly string[],
): string[] {
  const notes: string[] = [];
  if (settings === null) {
    notes.push(`não há ${PI_PROJECT_SETTINGS} neste checkout: nenhum padrão de projeto a aplicar.`);
  } else {
    notes.push(
      `${PI_PROJECT_SETTINGS} só vale depois que o projeto é confiado no Pi (trust); aqui os padrões são aplicados como o Pi aplicaria com trust.`,
    );
    if (patterns.length === 0) {
      notes.push(`\`skills\` de ${PI_PROJECT_SETTINGS} está vazio: nada a filtrar.`);
    }
  }
  if (collisions.length > 0) {
    notes.push(
      "o Pi descobre `.pi/skills` antes de .agents/skills: numa colisão de nome entre candidatos habilitados o primeiro vence e o segundo é ignorado.",
    );
  }
  return notes;
}

function providerNotes(provider: Provider, hasClaudeSkillsDir: boolean): string[] {
  if (provider === "codex") {
    return [
      "o `codex` lê `.agents/skills` direto: não há materialização de arquivos.",
      `a distribuição declarada não se aplica ao codex: ele carrega todas as skills canônicas, e por isso \`enable|disable --provider codex\` é recusado (a distribuição vale para ${DISTRIBUTION_PROVIDERS.join(" e ")}).`,
    ];
  }
  if (provider === "claude") {
    return hasClaudeSkillsDir
      ? [
          "o relatório compara `.claude/skills` com o declarado e não corrige nada: corrigir é o `sync` (#341).",
        ]
      : [
          "não há `.claude/skills` neste checkout: as declaradas ficam ocultas até o `sync` materializar os links.",
        ];
  }
  return [];
}

/** `SKILL.md` inválido não é carregado por nenhum provider; metadado tem motivo próprio. */
function validityReasons(entry: SkillEntry): ContextReason[] {
  const reasons: ContextReason[] = [];
  const problems = entry.problems.filter((problem) => problem !== "metadata-missing");
  if (problems.length > 0) {
    reasons.push({ code: "invalida", detail: `SKILL.md com problemas: ${problems.join(", ")}` });
  }
  if (entry.problems.includes("metadata-missing")) {
    reasons.push({ code: "metadado-ausente", detail: "falta agents/openai.yaml" });
  }
  return reasons;
}

/** Ordena os motivos pela ordem canônica, para o mesmo relatório sair sempre igual. */
export function sortReasons(reasons: ContextReason[]): ContextReason[] {
  return [...reasons].sort(
    (left, right) => REASON_ORDER.indexOf(left.code) - REASON_ORDER.indexOf(right.code),
  );
}
