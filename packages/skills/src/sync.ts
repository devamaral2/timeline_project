import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import { effective, readDistribution } from "./distribution";
import { readInventory, SKILL_FILE, SKILLS_DIRECTORY } from "./inventory";
import { isEnabledByOverrides } from "./patterns";
import {
  PI_PROJECT_SETTINGS,
  type PiPatternsPlan,
  planPiPatterns,
  readPiSettingsText,
} from "./settings";

/**
 * A materialização da distribuição declarada, sem copiar diretório nenhum: cada provider
 * recebe a declaração do jeito que ele entende.
 *
 * **Claude** — `.claude/skills/<nome>` vira um link relativo para `.agents/skills/<nome>`,
 * e o que a ferramenta criou fica registrado num manifesto no próprio diretório gerado
 * (ignorado pelo Git). Duas regras de segurança mandam no resto do arquivo:
 * 1. o `sync` só remove o que ele mesmo criou e que ninguém trocou depois — o manifesto
 *    guarda o destino exato, e um link apontado para outro lugar deixa de ser dele;
 * 2. qualquer entrada desconhecida em `.claude/skills` é preservada e reportada, nunca
 *    apagada, mesmo que esteja no caminho de uma skill declarada (aí vira conflito).
 *
 * **Pi** — nada de arquivos: a skill desligada vira um padrão de override `!<nome>` na
 * chave `skills` de `.pi/settings.json`, que o Pi aplica por cima do que ele descobre em
 * `.agents/skills` (ver `settings.ts` e `patterns.ts`). O Codex lê o diretório canônico e
 * não precisa de nada.
 *
 * O settings do Pi é planejado antes da primeira escrita: um arquivo quebrado falha a
 * execução sem ter criado nem removido link nenhum do Claude.
 */
export const SYNC_DIRECTORY = ".claude/skills";
export const SYNC_PROVIDER = "claude";
export const SYNC_VERSION = 1;
/** O provider que recebe a distribuição como padrões de override, sem link nenhum. */
export const PI_PROVIDER = "pi";
/** A versão do relatório do `--json` (o manifesto do Claude tem versão própria). */
export const SYNC_REPORT_VERSION = 2;
export const SYNC_MANIFEST = ".skills-sync.json";
export const SYNC_MANIFEST_FILE = `${SYNC_DIRECTORY}/${SYNC_MANIFEST}`;
export const SYNC_LINK_PREFIX = "../../.agents/skills";

/** A mensagem legível de cada tipo de entrada do caminho (o `type` é quem decide). */
const ENTRY_LABEL: Record<EntryType, string> = {
  directory: "diretório",
  file: "arquivo",
  special: "entrada especial",
};
export const SYNC_MANIFEST_COMMENT =
  "Manifesto dos links gerados por `pnpm skills sync`: só o que está em `links` foi criado pela ferramenta e pode ser removido por ela; qualquer outra entrada de .claude/skills é preservada.";

export interface SyncManifest {
  version: number;
  comment: string;
  provider: string;
  /** Destino exato (o valor de `readlink`) de cada link que o `sync` criou. */
  links: Record<string, string>;
}

export interface SyncReport {
  version: number;
  dryRun: boolean;
  claude: ClaudeSyncReport;
  pi: PiSyncReport;
}

export interface ClaudeSyncReport {
  provider: string;
  directory: string;
  manifest: string;
  /** Links criados nesta execução (ou que seriam criados, com `--dry-run`). */
  created: string[];
  /** Links criados pelo `sync` e removidos porque a skill saiu do conjunto declarado. */
  removed: string[];
  /** Links que já apontavam para o destino declarado e continuam como estavam. */
  unchanged: string[];
  /** Entradas desconhecidas: preservadas, com o motivo na descrição. */
  preserved: SyncPreserved[];
  /** Entradas no caminho de uma skill declarada que o `sync` não toca: aí ele falha. */
  conflicts: SyncPreserved[];
  /** Se o conteúdo do manifesto mudou com esta execução. */
  changed: boolean;
}

/**
 * O que o `sync` fez no settings do Pi: os padrões `!<nome>` que passaram a existir, os
 * que saíram porque a skill foi religada, e o que ele não toca.
 */
export interface PiSyncReport {
  provider: string;
  settings: string;
  /** Padrões gravados nesta execução (ou que seriam gravados, com `--dry-run`). */
  added: string[];
  /** Padrões que saíram porque a skill voltou ao conjunto efetivo. */
  removed: string[];
  /** Padrões que já estavam no lugar certo. */
  unchanged: string[];
  /** Padrões que não são do `sync` (glob, caminho, `+`/`-`): preservados. */
  preserved: string[];
  /** Skills desligadas que um padrão mais forte do settings reativaria: aí ele falha. */
  conflicts: SyncPreserved[];
  /** Limitações e avisos deste provider (ex.: skill fora do repositório). */
  notes: string[];
  /** Se o arquivo de settings mudou com esta execução. */
  changed: boolean;
}

export interface SyncPreserved {
  name: string;
  detail: string;
}

export function linkTarget(name: string): string {
  return `${SYNC_LINK_PREFIX}/${name}`;
}

/**
 * As skills que o Claude deve carregar: as que a distribuição não desligou **e** que o
 * inventário considera válidas. A segunda metade não é zelo: o `context` conta como
 * "declarada" exatamente a skill sem nenhum motivo de exclusão, então materializar uma
 * skill inválida faria o relatório acusar `fora-de-sincronia` no que o `sync` acabou de
 * criar.
 */
export function declaredSkills(cwd: string, distribution = readDistribution(cwd)): string[] {
  return readInventory(cwd)
    .filter((entry) => entry.problems.length === 0)
    .map((entry) => entry.name)
    .filter((name) => effective(distribution, name, SYNC_PROVIDER));
}

/** Lê o manifesto; ausente vale um manifesto vazio (nada foi criado ainda). */
export function readSyncManifest(cwd: string): SyncManifest {
  let text: string;
  try {
    text = readFileSync(join(cwd, SYNC_MANIFEST_FILE), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return { version: SYNC_VERSION, comment: SYNC_MANIFEST_COMMENT, provider: SYNC_PROVIDER, links: {} };
    }
    throw new Error(`Não consegui ler ${SYNC_MANIFEST_FILE}: ${reason(error)}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${SYNC_MANIFEST_FILE} não é JSON válido (${reason(error)}); apague ${SYNC_DIRECTORY} e rode o comando de novo`,
    );
  }
  return parseManifest(raw);
}

export function serializeSyncManifest(manifest: SyncManifest): string {
  const links: Record<string, string> = {};
  for (const name of Object.keys(manifest.links).sort()) {
    links[name] = manifest.links[name];
  }
  return `${JSON.stringify(
    {
      version: manifest.version,
      $comment: manifest.comment,
      provider: manifest.provider,
      links,
    },
    null,
    2,
  )}\n`;
}

export type EntryType = "directory" | "file" | "special";

export type EntryState =
  | { kind: "absent" }
  | { kind: "link"; target: string }
  | { kind: "other"; type: EntryType; detail: string };

/** O que existe no caminho: nada, um link (com o destino literal) ou outra coisa. */
export function describeEntry(path: string): EntryState {
  let stats: Stats;
  try {
    stats = lstatSync(path);
  } catch (error) {
    if (isMissingFile(error)) {
      return { kind: "absent" };
    }
    throw error;
  }
  if (stats.isSymbolicLink()) {
    return { kind: "link", target: readlinkSync(path) };
  }
  const type = entryType(stats);
  return { kind: "other", type, detail: ENTRY_LABEL[type] };
}

/**
 * Alinha `.claude/skills` com a distribuição declarada. Devolve o relatório do que foi
 * feito (ou do que seria feito, com `--dry-run`); erros de leitura/escrita viram exceção
 * e o CLI os transforma em mensagem com saída diferente de zero.
 */
export function syncClaudeSkills(
  cwd: string,
  options: { dryRun?: boolean } = {},
): ClaudeSyncReport {
  const dryRun = options.dryRun ?? false;
  // Antes de qualquer leitura no diretório gerado: se o caminho não é um diretório de
  // verdade, o `sync` não tem onde escrever e não é ele quem conserta isso.
  assertRealDirectory(join(cwd, ".claude"), ".claude");
  assertRealDirectory(join(cwd, SYNC_DIRECTORY), SYNC_DIRECTORY);
  const declared = declaredSkills(cwd);
  const declaredSet = new Set(declared);
  const manifest = readSyncManifest(cwd);
  const directory = join(cwd, SYNC_DIRECTORY);

  const created: string[] = [];
  const removed: string[] = [];
  const unchanged: string[] = [];
  const preserved: SyncPreserved[] = [];
  const conflicts: SyncPreserved[] = [];
  const links: Record<string, string> = {};

  // O universo é tudo o que a declaração pede, mais tudo o que o manifesto lembra, mais
  // tudo o que já está no disco: é assim que um link alheio entra no relatório mesmo sem
  // ser canônico nem estar registrado.
  const names = [
    ...new Set([...declared, ...Object.keys(manifest.links), ...listGeneratedEntries(directory)]),
  ].sort();
  for (const name of names) {
    const target = linkTarget(name);
    const state = describeEntry(join(directory, name));
    const recorded = manifest.links[name];
    const ours = recorded !== undefined && state.kind === "link" && state.target === recorded;

    if (declaredSet.has(name)) {
      if (state.kind === "absent") {
        if (!dryRun) {
          mkdirSync(directory, { recursive: true });
          symlinkSync(target, join(directory, name), "dir");
        }
        created.push(name);
        links[name] = target;
        continue;
      }
      if (state.kind === "link" && state.target === target) {
        if (recorded === target) {
          unchanged.push(name);
          links[name] = target;
        } else {
          // Já está certo, mas não foi o `sync` quem fez: reporta e não adota.
          preserved.push({
            name,
            detail: `já aponta para ${target}, mas não é um link criado pelo sync`,
          });
        }
        continue;
      }
      // Uma entrada desconhecida no caminho de uma skill declarada: o `sync` não
      // destrói para abrir espaço, ele falha e diz o que encontrou.
      conflicts.push({ name, detail: conflictDetail(state, recorded) });
      continue;
    }

    // Fora do conjunto declarado: só o que o `sync` criou (e que ninguém trocou) sai.
    if (state.kind === "absent") {
      continue;
    }
    if (ours) {
      if (!dryRun) {
        unlinkSync(join(directory, name));
      }
      removed.push(name);
      continue;
    }
    preserved.push({ name, detail: changedLinkDetail(state, recorded) });
  }

  // Sem link nenhum e sem manifesto anterior, `.claude/skills` nem chega a existir: um
  // diretório vazio não é um artefato gerado, é sujeira.
  const existingText = existingManifestText(cwd);
  const nextText = serializeSyncManifest({ ...manifest, links });
  const changed =
    nextText !== existingText && (existingText !== "" || Object.keys(links).length > 0);
  if (changed && !dryRun) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(cwd, SYNC_MANIFEST_FILE), nextText);
  }

  return {
    provider: SYNC_PROVIDER,
    directory: SYNC_DIRECTORY,
    manifest: SYNC_MANIFEST_FILE,
    created,
    removed,
    unchanged,
    preserved,
    conflicts,
    changed,
  };
}

interface PiPlan {
  report: PiSyncReport;
  /** O texto novo do settings; `null` quando o arquivo não existe e nada muda. */
  text: string | null;
}

/**
 * Planeja a materialização do Pi sem escrever nada: lê a distribuição, o inventário e o
 * settings, e decide quais `!<nome>` faltam. Erro de leitura/validação do settings sai
 * daqui — antes de o `sync` tocar em qualquer link do Claude.
 */
function planPiSync(cwd: string): PiPlan {
  assertRealDirectory(join(cwd, ".pi"), ".pi");
  assertRealSettingsFile(join(cwd, PI_PROJECT_SETTINGS));
  const distribution = readDistribution(cwd);
  const inventory = readInventory(cwd);
  const managed = new Set(inventory.map((entry) => entry.name));
  const disable = inventory
    .map((entry) => entry.name)
    .filter((name) => !effective(distribution, name, PI_PROVIDER));
  const text = readPiSettingsText(cwd);
  const plan: PiPatternsPlan = planPiPatterns(text, { disable, managed });

  // Um `+path` do settings reativa a skill depois do `!` (a ordem do Pi é
  // `!` -> `+` -> `-`), e o `sync` não apaga um padrão que não é dele: aí a declaração é
  // inalcançável e ele diz isso em vez de fingir que sincronizou.
  const conflicts: SyncPreserved[] = [];
  for (const name of disable) {
    const directory = join(cwd, SKILLS_DIRECTORY, name);
    const verdict = isEnabledByOverrides(
      { file: join(directory, SKILL_FILE), directory },
      plan.patterns,
      join(cwd, ".agents"),
    );
    if (verdict.enabled) {
      conflicts.push({
        name,
        detail: `o padrão "${verdict.pattern ?? "?"}" de ${PI_PROJECT_SETTINGS} reativa esta skill; o sync não mexe nele`,
      });
    }
  }

  return {
    text: plan.text,
    report: {
      provider: PI_PROVIDER,
      settings: PI_PROJECT_SETTINGS,
      added: plan.added,
      removed: plan.removed,
      unchanged: plan.unchanged,
      preserved: plan.preserved,
      conflicts,
      notes: piNotes(distribution, managed, text, plan),
      changed: plan.changed,
    },
  };
}

/**
 * As limitações que só aparecem quando são relevantes: uma skill desligada na declaração
 * que não está no repositório (padrão de projeto não alcança skill de usuário nem de
 * pacote) e o caso em que o arquivo de settings nem chega a existir.
 */
function piNotes(
  distribution: ReturnType<typeof readDistribution>,
  managed: ReadonlySet<string>,
  text: string | null,
  plan: PiPatternsPlan,
): string[] {
  const notes: string[] = [];
  for (const name of Object.keys(distribution.assignments).sort()) {
    if (managed.has(name) || effective(distribution, name, PI_PROVIDER)) {
      continue;
    }
    notes.push(
      `${name} está desligada para o pi na distribuição, mas não existe em ${SKILLS_DIRECTORY}: padrão de projeto não alcança skill de usuário nem de pacote.`,
    );
  }
  if (text === null && !plan.changed) {
    notes.push(
      `não há ${PI_PROJECT_SETTINGS} e nenhuma skill desligada para o pi: o arquivo não foi criado.`,
    );
  }
  return notes;
}

/**
 * Alinha os dois providers com a distribuição declarada: os links do Claude e os padrões
 * de override do Pi. O settings é planejado primeiro, para um arquivo quebrado falhar a
 * execução antes de qualquer escrita.
 */
export function syncSkills(cwd: string, options: { dryRun?: boolean } = {}): SyncReport {
  const dryRun = options.dryRun ?? false;
  const pi = planPiSync(cwd);
  const claude = syncClaudeSkills(cwd, { dryRun });

  if (pi.report.changed && !dryRun && pi.text !== null) {
    try {
      mkdirSync(join(cwd, ".pi"), { recursive: true });
      writeFileSync(join(cwd, PI_PROJECT_SETTINGS), pi.text);
    } catch (error) {
      throw new Error(`Não consegui escrever ${PI_PROJECT_SETTINGS}: ${reason(error)}`);
    }
  }

  return { version: SYNC_REPORT_VERSION, dryRun, claude, pi: pi.report };
}

/**
 * O settings não pode ser um link: escrever nele mudaria um arquivo que está fora do
 * repositório (ou pior, um arquivo versionado alheio).
 */
function assertRealSettingsFile(path: string): void {
  const state = describeEntry(path);
  if (state.kind === "link") {
    throw new Error(
      `${PI_PROJECT_SETTINGS} não é um arquivo de verdade: é um link para ${state.target}; apague o link e rode o comando de novo`,
    );
  }
  if (state.kind === "other" && state.type !== "file") {
    throw new Error(
      `${PI_PROJECT_SETTINGS} existe e não é um arquivo: é ${state.detail}; apague e rode o comando de novo`,
    );
  }
}

/**
 * O caminho precisa ser um diretório de verdade: ausente ainda dá para criar, mas um link
 * (que levaria as escritas para fora do repositório) ou um arquivo são recusa.
 */
function assertRealDirectory(path: string, label: string): void {
  const state = describeEntry(path);
  if (state.kind === "absent") {
    return;
  }
  if (state.kind === "link") {
    throw new Error(
      `${label} não é um diretório de verdade: é um link para ${state.target}; apague o link e rode o comando de novo`,
    );
  }
  if (state.kind !== "other" || state.type !== "directory") {
    throw new Error(
      `${label} existe e não é um diretório: é ${state.kind === "other" ? state.detail : "link"}; apague e rode o comando de novo`,
    );
  }
}

/** Os nomes de entrada do diretório gerado; vazio quando ele ainda não existe. */
export function listGeneratedEntries(directory: string): string[] {
  try {
    return readdirSync(directory).filter((name) => !name.startsWith("."));
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
}

/** Por que uma skill declarada não pôde ser materializada sem destruir o que está lá. */
function conflictDetail(state: EntryState, recorded: string | undefined): string {
  const now =
    state.kind === "link"
      ? `link para ${state.target}`
      : state.kind === "other"
        ? state.detail
        : "nada";
  if (recorded !== undefined) {
    return `o link criado pelo sync foi trocado: ${now}; não será tocado`;
  }
  return `existe e não é um link criado pelo sync: ${now}; não será tocado`;
}

/**
 * O complemento do motivo de uma entrada que o `sync` não vai tocar: o que ela é hoje e,
 * quando havia um registro, o que o registro esperava.
 */
function changedLinkDetail(state: EntryState, recorded: string | undefined): string {
  const now =
    state.kind === "absent"
      ? "sumiu do disco"
      : state.kind === "link"
        ? `link para ${state.target}`
        : state.detail;
  if (recorded === undefined) {
    return `não é um link criado pelo sync: ${now}`;
  }
  return `o link criado pelo sync foi trocado: ${now}`;
}

function existingManifestText(cwd: string): string {
  try {
    return readFileSync(join(cwd, SYNC_MANIFEST_FILE), "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return "";
    }
    throw error;
  }
}

export function kindOf(stats: Stats): string {
  return ENTRY_LABEL[entryType(stats)];
}

/** O tipo da entrada: é por ele que quem decide, nunca pela mensagem localizada. */
function entryType(stats: Stats): EntryType {
  if (stats.isDirectory()) {
    return "directory";
  }
  if (stats.isFile()) {
    return "file";
  }
  return "special";
}

function parseManifest(raw: unknown): SyncManifest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${SYNC_MANIFEST_FILE} precisa ser um objeto JSON; apague ${SYNC_DIRECTORY} e rode o comando de novo`);
  }
  const document = raw as Record<string, unknown>;
  if (document.version !== SYNC_VERSION) {
    throw new Error(
      `${SYNC_MANIFEST_FILE} está na versão ${JSON.stringify(document.version)}; esta ferramenta fala a versão ${SYNC_VERSION}`,
    );
  }
  const rawLinks = document.links ?? {};
  if (typeof rawLinks !== "object" || rawLinks === null || Array.isArray(rawLinks)) {
    throw new Error(`${SYNC_MANIFEST_FILE}: "links" precisa ser um objeto`);
  }
  const links: Record<string, string> = {};
  for (const [name, value] of Object.entries(rawLinks as Record<string, unknown>)) {
    if (typeof value !== "string") {
      throw new Error(`${SYNC_MANIFEST_FILE}: "links.${name}" precisa ser texto`);
    }
    links[name] = value;
  }
  return {
    version: SYNC_VERSION,
    comment:
      typeof document.$comment === "string" ? document.$comment : SYNC_MANIFEST_COMMENT,
    provider:
      typeof document.provider === "string" ? document.provider : SYNC_PROVIDER,
    links,
  };
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "ENOENT"
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
