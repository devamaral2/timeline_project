import { join } from "node:path";
import { type Distribution, effective } from "./distribution";
import type { Finding } from "./doctor";
import { readInventory, SKILLS_DIRECTORY } from "./inventory";
import { isEnabledByOverrides } from "./patterns";
import { PI_PROJECT_SETTINGS, parsePiSettings, readPiSettingsText } from "./settings";
import {
  declaredSkills,
  describeEntry,
  linkTarget,
  listGeneratedEntries,
  readSyncManifest,
  realDirectoryProblem,
  type SyncManifest,
  SYNC_DIRECTORY,
  type EntryState,
} from "./sync";

/**
 * O drift entre o que a distribuição declara e o que está materializado no disco, nos
 * dois sentidos: o declarado que não chegou lá e o que está lá sem ter sido declarado.
 *
 * O `claude` materializa links em `.claude/skills` (artefato por checkout, ignorado pelo
 * Git), então num clone que nunca rodou o `sync` o diretório não existe e **nada** do que
 * está declarado foi materializado: isso é drift, e é o que faz o gate falhar antes do
 * primeiro `pnpm skills sync`. O `pi` materializa padrões `!<nome>` em
 * `.pi/settings.json`, que é um arquivo do repositório — aí o padrão que falta já é
 * divergência, mesmo sem o arquivo existir.
 *
 * Nada aqui corrige: quem corrige é o `sync`.
 */
export function readDriftFindings(cwd: string, distribution: Distribution | null): Finding[] {
  return [...claudeFindings(cwd, distribution), ...piFindings(cwd, distribution)];
}

function claudeFindings(cwd: string, distribution: Distribution | null): Finding[] {
  const parent = realDirectoryProblem(join(cwd, ".claude"), ".claude");
  if (parent !== null) {
    return [{ scope: "claude", code: "claude-invalido", target: ".claude", detail: parent }];
  }
  const directory = join(cwd, SYNC_DIRECTORY);
  const state = describeEntry(directory);

  if (state.kind === "absent") {
    // Sem o diretório, nenhum link foi criado. O achado é um só (o diretório), com a
    // contagem do que ficou de fora: listar 50 skills ausentes afogaria o gate.
    const declared = distribution === null ? [] : declaredSkills(cwd, distribution);
    if (declared.length === 0) {
      return [];
    }
    return [
      {
        scope: "claude",
        code: "claude-drift-ausente",
        target: SYNC_DIRECTORY,
        detail: `${SYNC_DIRECTORY} não existe: ${plural(declared.length, "skill declarada", "skills declaradas")} para o claude ${declared.length === 1 ? "não foi materializada" : "não foram materializadas"}; rode \`pnpm skills sync\``,
      },
    ];
  }
  if (state.kind === "link") {
    return [
      {
        scope: "claude",
        code: "claude-invalido",
        target: SYNC_DIRECTORY,
        detail: `${SYNC_DIRECTORY} é um link para ${state.target}, mas precisa ser um diretório gerado pelo sync`,
      },
    ];
  }
  if (!isDirectory(state)) {
    return [
      {
        scope: "claude",
        code: "claude-invalido",
        target: SYNC_DIRECTORY,
        detail: `${SYNC_DIRECTORY} existe e não é um diretório: é ${state.detail}`,
      },
    ];
  }

  const declared = distribution === null ? null : new Set(declaredSkills(cwd, distribution));
  const findings = [
    ...(declared === null ? [] : declaredFindings(cwd, directory, declared)),
    ...manifestFindings(cwd, directory, declared),
  ];
  return findings;
}

/** O declarado contra o disco: quem falta, quem sobra e qual link aponta para o lugar errado. */
function declaredFindings(cwd: string, directory: string, declared: Set<string>): Finding[] {
  const findings: Finding[] = [];
  const onDisk = new Set(listGeneratedEntries(directory));
  const canonical = new Set(readInventory(cwd).map((entry) => entry.name));

  for (const name of [...declared].sort()) {
    if (!onDisk.has(name)) {
      findings.push({
        scope: "claude",
        code: "claude-drift-faltando",
        target: name,
        detail: `declarada para o claude, mas ausente de ${SYNC_DIRECTORY}`,
      });
    }
  }

  for (const name of [...onDisk].sort()) {
    if (!declared.has(name)) {
      findings.push({
        scope: "claude",
        code: "claude-drift-sobrando",
        target: name,
        detail: canonical.has(name)
          ? `em ${SYNC_DIRECTORY}, mas fora do conjunto declarado (desligada ou inválida)`
          : `em ${SYNC_DIRECTORY}, mas não é uma skill canônica de ${SKILLS_DIRECTORY}`,
      });
      continue;
    }
    const state = describeEntry(join(directory, name));
    if (state.kind !== "link" || state.target !== linkTarget(name)) {
      findings.push({
        scope: "claude",
        code: "claude-drift-alvo",
        target: name,
        detail: `em ${SYNC_DIRECTORY}, mas não aponta para ${SKILLS_DIRECTORY}/${name}`,
      });
    }
  }
  return findings;
}

/**
 * O manifesto do `sync` diz o que a ferramenta criou. Registro sem link (ou com link
 * trocado) é drift: a próxima execução do `sync` não reconhece o que está lá.
 */
function manifestFindings(
  cwd: string,
  directory: string,
  declared: Set<string> | null,
): Finding[] {
  let manifest: SyncManifest;
  try {
    manifest = readSyncManifest(cwd);
  } catch (error) {
    return [
      {
        scope: "claude",
        code: "claude-drift-manifesto",
        target: SYNC_DIRECTORY,
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }

  const findings: Finding[] = [];
  for (const name of Object.keys(manifest.links).sort()) {
    const target = manifest.links[name];
    const state = describeEntry(join(directory, name));
    if (state.kind === "absent") {
      if (declared?.has(name) === true) {
        // Já relatado como `claude-drift-faltando`: o link sumiu, e o manifesto também.
        continue;
      }
      findings.push({
        scope: "claude",
        code: "claude-drift-manifesto",
        target: name,
        detail: "o manifesto registra um link, mas ele não está no disco",
      });
      continue;
    }
    if (state.kind !== "link") {
      findings.push({
        scope: "claude",
        code: "claude-drift-manifesto",
        target: name,
        detail: `o manifesto registra um link, mas a entrada é ${state.detail}`,
      });
      continue;
    }
    if (state.target !== target) {
      findings.push({
        scope: "claude",
        code: "claude-drift-manifesto",
        target: name,
        detail: `o manifesto registra ${target}, mas o link não aponta para lá`,
      });
    }
  }
  return findings;
}

function piFindings(cwd: string, distribution: Distribution | null): Finding[] {
  const parent = realDirectoryProblem(join(cwd, ".pi"), ".pi");
  if (parent !== null) {
    return [{ scope: "pi", code: "pi-settings-invalido", target: ".pi", detail: parent }];
  }
  const state = describeEntry(join(cwd, PI_PROJECT_SETTINGS));
  if (state.kind === "link") {
    return [
      {
        scope: "pi",
        code: "pi-settings-invalido",
        target: PI_PROJECT_SETTINGS,
        detail: `${PI_PROJECT_SETTINGS} é um link para ${state.target}; o sync não escreve através de um link`,
      },
    ];
  }
  if (state.kind === "other" && !isFile(state)) {
    return [
      {
        scope: "pi",
        code: "pi-settings-invalido",
        target: PI_PROJECT_SETTINGS,
        detail: `${PI_PROJECT_SETTINGS} existe e não é um arquivo: é ${state.detail}`,
      },
    ];
  }

  let patterns: string[];
  try {
    const text = readPiSettingsText(cwd);
    patterns = text === null ? [] : parsePiSettings(text).patterns;
  } catch (error) {
    return [
      {
        scope: "pi",
        code: "pi-settings-invalido",
        target: PI_PROJECT_SETTINGS,
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }

  if (distribution === null) {
    return [];
  }

  const findings: Finding[] = [];
  for (const entry of readInventory(cwd)) {
    const pattern = `!${entry.name}`;
    const materialized = patterns.includes(pattern);
    if (!effective(distribution, entry.name, "pi")) {
      if (!materialized) {
        findings.push({
          scope: "pi",
          code: "pi-drift-faltando",
          target: entry.name,
          detail: `a distribuição desliga esta skill para o pi, mas não há "${pattern}" em ${PI_PROJECT_SETTINGS}`,
        });
        continue;
      }
      const verdict = isEnabledByOverrides(
        { file: join(cwd, SKILLS_DIRECTORY, entry.name, "SKILL.md"), directory: join(cwd, SKILLS_DIRECTORY, entry.name) },
        patterns,
        join(cwd, ".pi"),
      );
      if (verdict.enabled) {
        findings.push({
          scope: "pi",
          code: "pi-drift-reativada",
          target: entry.name,
          detail: `o padrão "${verdict.pattern ?? "?"}" de ${PI_PROJECT_SETTINGS} reativa esta skill que a distribuição desliga`,
        });
      }
      continue;
    }
    if (materialized) {
      findings.push({
        scope: "pi",
        code: "pi-drift-sobrando",
        target: entry.name,
        detail: `há "${pattern}" em ${PI_PROJECT_SETTINGS}, mas a distribuição não desliga esta skill para o pi`,
      });
    }
  }
  return findings;
}

function isDirectory(state: EntryState): boolean {
  return state.kind === "other" && state.type === "directory";
}

function isFile(state: EntryState): boolean {
  return state.kind === "other" && state.type === "file";
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
