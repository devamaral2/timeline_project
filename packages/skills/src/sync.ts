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
import { readInventory } from "./inventory";

/**
 * A materialização do Claude: `.claude/skills/<nome>` vira um link relativo para
 * `.agents/skills/<nome>`, e o que a ferramenta criou fica registrado num manifesto no
 * próprio diretório gerado (ignorado pelo Git). O link só existe para o provider que
 * **precisa** dele: o Codex e o Pi leem o diretório canônico.
 *
 * Duas regras de segurança mandam no resto do arquivo:
 * 1. o `sync` só remove o que ele mesmo criou e que ninguém trocou depois — o manifesto
 *    guarda o destino exato, e um link apontado para outro lugar deixa de ser dele;
 * 2. qualquer entrada desconhecida em `.claude/skills` é preservada e reportada, nunca
 *    apagada, mesmo que esteja no caminho de uma skill declarada (aí vira conflito).
 */
export const SYNC_DIRECTORY = ".claude/skills";
export const SYNC_PROVIDER = "claude";
export const SYNC_VERSION = 1;
export const SYNC_MANIFEST = ".skills-sync.json";
export const SYNC_MANIFEST_FILE = `${SYNC_DIRECTORY}/${SYNC_MANIFEST}`;
export const SYNC_LINK_PREFIX = "../../.agents/skills";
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
  provider: string;
  directory: string;
  manifest: string;
  dryRun: boolean;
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
export function declaredSkills(cwd: string): string[] {
  const distribution = readDistribution(cwd);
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

type EntryState =
  | { kind: "absent" }
  | { kind: "link"; target: string }
  | { kind: "other"; detail: string };

/** O que existe no caminho: nada, um link (com o destino literal) ou outra coisa. */
function describeEntry(path: string): EntryState {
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
  return { kind: "other", detail: kindOf(stats) };
}

/**
 * Alinha `.claude/skills` com a distribuição declarada. Devolve o relatório do que foi
 * feito (ou do que seria feito, com `--dry-run`); erros de leitura/escrita viram exceção
 * e o CLI os transforma em mensagem com saída diferente de zero.
 */
export function syncClaudeSkills(
  cwd: string,
  options: { dryRun?: boolean } = {},
): SyncReport {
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
    ...new Set([...declared, ...Object.keys(manifest.links), ...listDirectory(directory)]),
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
    version: SYNC_VERSION,
    provider: SYNC_PROVIDER,
    directory: SYNC_DIRECTORY,
    manifest: SYNC_MANIFEST_FILE,
    dryRun,
    created,
    removed,
    unchanged,
    preserved,
    conflicts,
    changed,
  };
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
  if (state.detail !== "diretório") {
    throw new Error(
      `${label} existe e não é um diretório: é ${state.detail}; apague e rode o comando de novo`,
    );
  }
}

/** Os nomes de entrada do diretório gerado; vazio quando ele ainda não existe. */
function listDirectory(directory: string): string[] {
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

function kindOf(stats: Stats): string {
  if (stats.isDirectory()) {
    return "diretório";
  }
  if (stats.isFile()) {
    return "arquivo";
  }
  return "entrada especial";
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
