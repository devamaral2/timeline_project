import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { AgentFileInputError, AgentFileNotFoundError } from "./errors";

/**
 * Skills e agentes como arquivos numa pasta compartilhada entre a API e o worker (ADR 0005; a pasta guarda `hermes/` por compatibilidade, ADR 0044).
 * Os conteudos so existem aqui; o banco guarda artefatos que apontam para os arquivos. O agente de edicao de arquivo (worker) edita a
 * pasta; a API le de tempos em tempos, registra o que mudou e guarda o texto anterior em `.backups/`,
 * para que qualquer edicao possa ser desfeita.
 */

const HERMES_DIR = "hermes";
const BACKUP_DIR = ".backups";
const MAX_FILE_BYTES = 256 * 1024;
const BACKUP_ID = /^[\w.-]+\.bak$/;

export type AgentFileKind = "skill" | "agent";

/** O que os artefatos `skill`/`agent` mostram de um arquivo. Nunca o conteudo. */
export interface AgentFileEntry {
  /** Caminho relativo a pasta, sempre com `/`. */
  path: string;
  kind: AgentFileKind;
  hash: string;
  /** O arquivo sumiu da pasta; o ultimo texto continua guardado e pode ser restaurado. */
  missing: boolean;
  /** Tags de uso declaradas no cabecalho (frontmatter) do arquivo, em minusculas. */
  tags: string[];
  /** O `description` do cabecalho do arquivo; vazio quando nao ha. */
  description: string;
}

export interface AgentFileBackup {
  id: string;
  path: string;
  createdAt: Date;
  sizeBytes: number;
}

interface Tracked {
  text: string;
  hash: string;
  missing: boolean;
}

export interface AgentFilesOptions {
  /** Quantos backups ficam por arquivo; os mais antigos saem primeiro. */
  retention?: number;
  /** Intervalo da leitura da pasta (ms). Leitura periodica porque inotify nao atravessa todo volume montado. */
  pollMs?: number;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function kindOf(path: string): AgentFileKind {
  return path.startsWith(`${HERMES_DIR}/agents/`) ? "agent" : "skill";
}

/**
 * So o que e skill ou agente: `SKILL.md` de cada skill e os `.md` de `hermes/agents/`. O resto da pasta de
 * skills (DESCRIPTION.md, referencias, scripts, estado do agente) e do agente e nao vira artefato.
 */
function isTracked(path: string): boolean {
  if (path.startsWith(`${HERMES_DIR}/agents/`)) return path.endsWith(".md");
  return path.startsWith(`${HERMES_DIR}/skills/`) && path.endsWith("/SKILL.md");
}

function splitTags(value: string): string[] {
  return value.split(",").map((tag) => tag.trim().replace(/^["']|["']$/g, "").trim()).filter(Boolean);
}

/**
 * As tags de uso no cabecalho `---` do arquivo: a chave `tags` em qualquer nivel (`tags:` solta ou
 * `metadata.hermes.tags`), como lista `[a, b]`, lista com `- a` ou texto separado por virgulas.
 */
const isSpace = (char: string | undefined): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f" || char === "\v";

function indentOf(line: string): number {
  let index = 0;
  while (index < line.length && isSpace(line[index])) index += 1;
  return index;
}

/** Tira o comentario ` # ...` de um valor YAML numa passada linear. */
function withoutComment(value: string): string {
  for (let index = 1; index < value.length; index += 1) {
    if (value[index] === "#" && isSpace(value[index - 1])) {
      let end = index;
      while (end > 0 && isSpace(value[end - 1])) end -= 1;
      return value.slice(0, end);
    }
  }
  return value;
}

function afterKey(line: string, key: string): string | undefined {
  if (!line.startsWith(key)) return undefined;
  const rest = line.slice(key.length);
  let index = 0;
  while (index < rest.length && isSpace(rest[index])) index += 1;
  return rest[index] === ":" ? rest.slice(index + 1) : undefined;
}

function descriptionValue(line: string): string | undefined {
  const rest = afterKey(line, "description");
  return rest === undefined ? undefined : rest.trim();
}

export function parseFrontmatterTags(text: string): string[] {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return [];
  const lines = (match[1] ?? "").split(/\r?\n/);
  const tags: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const indent = indentOf(line);
    const rest = line.slice(indent);
    if (!rest.startsWith("tags")) continue;
    const after = rest.slice(4);
    let colon = 0;
    while (colon < after.length && isSpace(after[colon])) colon += 1;
    if (after[colon] !== ":") continue;
    const inline = withoutComment(after.slice(colon + 1)).trim();
    if (inline) {
      tags.push(...splitTags(inline.replace(/^\[/, "").replace(/\]$/, "")));
      continue;
    }
    for (let next = index + 1; next < lines.length; next += 1) {
      const nextLine = lines[next] ?? "";
      const itemIndent = indentOf(nextLine);
      if (itemIndent < indent) break;
      const itemRest = nextLine.slice(itemIndent);
      if (!itemRest.startsWith("-")) break;
      let start = 1;
      while (start < itemRest.length && isSpace(itemRest[start])) start += 1;
      if (start === 1) break;
      tags.push(...splitTags(withoutComment(itemRest.slice(start))));
    }
  }
  return [...new Set(tags.map((tag) => tag.toLowerCase()))];
}

/** O `description` do cabecalho `---`: texto numa linha, entre aspas ou em bloco (`>`, `>-`, `|`), unido em uma linha so. */
export function parseFrontmatterDescription(text: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return "";
  const lines = (match[1] ?? "").split(/\r?\n/);
  const index = lines.findIndex((line) => descriptionValue(line) !== undefined);
  if (index < 0) return "";
  const inline = descriptionValue(lines[index] ?? "") ?? "";
  if (inline && !/^[>|][+-]?$/.test(inline)) return inline.replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  const parts: string[] = [];
  for (const line of lines.slice(index + 1)) {
    if (line.trim() && indentOf(line) === 0) break;
    if (line.trim()) parts.push(line.trim());
  }
  return parts.join(" ");
}

export class AgentFilesService {
  private readonly dir: string;
  private readonly retention: number;
  private readonly pollMs: number;
  private readonly tracked = new Map<string, Tracked>();
  private queue: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private listeners: Array<(entries: AgentFileEntry[]) => void> = [];

  constructor(
    dir: string,
    options: AgentFilesOptions = {},
  ) {
    this.dir = resolve(dir);
    this.retention = options.retention ?? 50;
    this.pollMs = options.pollMs ?? 2000;
  }

  /** Cria as pastas que faltam, registra o que ja existe nelas e comeca a ler a pasta de tempos em tempos. */
  async start(): Promise<void> {
    await this.serial(async () => {
      await mkdir(join(this.dir, HERMES_DIR, "skills"), { recursive: true });
      await mkdir(join(this.dir, HERMES_DIR, "agents"), { recursive: true });
      await this.scan();
    });
    if (this.pollMs > 0 && !this.timer) {
      this.timer = setInterval(() => void this.reload().catch((error) => this.logError(error)), this.pollMs);
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Avisa quando uma leitura da pasta termina (para os artefatos acompanharem os arquivos). */
  onReconciled(listener: (entries: AgentFileEntry[]) => void): void {
    this.listeners.push(listener);
  }

  /** Le a pasta agora: registra arquivos novos, guarda backup do que mudou e marca o que sumiu. */
  reload(): Promise<void> {
    return this.serial(async () => {
      await this.scan();
      const entries = this.entries();
      for (const listener of this.listeners) listener(entries);
    });
  }

  entries(): AgentFileEntry[] {
    return [...this.tracked.entries()]
      .map(([path, item]) => ({ path, kind: kindOf(path), hash: item.hash, missing: item.missing, tags: parseFrontmatterTags(item.text), description: parseFrontmatterDescription(item.text) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Texto do arquivo como esta agora (ou o ultimo conhecido, se sumiu). */
  read(path: string): { path: string; text: string } {
    const item = this.tracked.get(path);
    if (!item) throw new AgentFileNotFoundError(path);
    return { path, text: item.text };
  }

  async listBackups(path: string): Promise<AgentFileBackup[]> {
    this.assertTracked(path);
    const folder = join(this.dir, BACKUP_DIR, path);
    await this.assertInside(folder);
    let names: string[];
    try {
      names = await readdir(folder);
    } catch {
      return [];
    }
    const backups: AgentFileBackup[] = [];
    for (const id of names.filter((name) => BACKUP_ID.test(name))) {
      const info = await stat(join(folder, id));
      backups.push({ id, path, createdAt: info.mtime, sizeBytes: info.size });
    }
    return backups.sort((a, b) => b.id.localeCompare(a.id));
  }

  /** Restaura um backup no arquivo. O texto atual vai para backup antes, entao a restauracao tambem se desfaz. */
  restoreBackup(path: string, id: string): Promise<AgentFileEntry[]> {
    return this.serial(async () => {
      this.assertTracked(path);
      if (!BACKUP_ID.test(id)) throw new AgentFileNotFoundError(id);
      await this.assertInside(join(this.dir, BACKUP_DIR, path));
      let text: string;
      try {
        text = await readFile(join(this.dir, BACKUP_DIR, path, id), "utf8");
      } catch {
        throw new AgentFileNotFoundError(id);
      }
      const current = this.tracked.get(path);
      if (current && !current.missing) await this.backup(path, current.text);
      await this.atomicWrite(path, text);
      this.tracked.set(path, { text, hash: sha(text), missing: false });
      return this.entries();
    });
  }

  /**
   * Grava o texto novo de um arquivo que ja e conhecido (edicao pelo app, ADR 0006). O texto anterior vai para
   * backup antes, entao a edicao tambem se desfaz. Quem escreve nao cria arquivos nem escolhe caminho: so troca
   * o texto de um skill ou agente que a pasta ja tem. Sessoes de agente que ja leram o arquivo nao mudam; as novas
   * leem o texto novo.
   */
  write(path: string, text: string): Promise<AgentFileEntry[]> {
    return this.serial(async () => {
      this.assertTracked(path);
      if (Buffer.byteLength(text, "utf8") > MAX_FILE_BYTES) throw new AgentFileInputError("O arquivo passou do limite de 256 KB.");
      const current = this.tracked.get(path);
      if (current && !current.missing && current.text === text) return this.entries();
      if (current && !current.missing) await this.backup(path, current.text);
      await this.atomicWrite(path, text);
      this.tracked.set(path, { text, hash: sha(text), missing: false });
      const entries = this.entries();
      for (const listener of this.listeners) listener(entries);
      return entries;
    });
  }

  // --- helpers -------------------------------------------------------------------------------

  private async scan(): Promise<void> {
    const found = new Map<string, string>();
    await this.assertInside(join(this.dir, HERMES_DIR));
    await this.walk(join(this.dir, HERMES_DIR), HERMES_DIR, found);
    for (const [path, text] of found) {
      const known = this.tracked.get(path);
      const hash = sha(text);
      if (known && known.hash === hash && !known.missing) continue;
      if (known && !known.missing) await this.backup(path, known.text);
      this.tracked.set(path, { text, hash, missing: false });
    }
    for (const [path, item] of this.tracked) {
      if (!found.has(path)) item.missing = true;
    }
  }

  private async walk(absolute: string, relative: string, found: Map<string, string>): Promise<void> {
    let names: string[];
    try {
      names = await readdir(absolute);
    } catch {
      return;
    }
    for (const name of names) {
      // Pastas ocultas (.locks, .curator_backups...) sao estado do agente, nao skills.
      if (name.startsWith(".")) continue;
      const childAbsolute = join(absolute, name);
      const childRelative = `${relative}/${name}`;
      // `lstat`: um link (para arquivo ou pasta) nunca e seguido; ele poderia apontar para fora da pasta.
      const info = await lstat(childAbsolute);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) await this.walk(childAbsolute, childRelative, found);
      else if (info.isFile() && isTracked(childRelative) && info.size <= MAX_FILE_BYTES) {
        found.set(childRelative, await readFile(childAbsolute, "utf8"));
      }
    }
  }

  private assertTracked(path: string): void {
    if (!this.tracked.has(path)) throw new AgentFileNotFoundError(path);
  }

  private async backup(path: string, text: string): Promise<void> {
    const folder = join(this.dir, BACKUP_DIR, path);
    await this.assertInside(folder);
    await mkdir(folder, { recursive: true });
    await this.assertInside(folder);
    const hash = sha(text).slice(0, 8);
    const existing = (await readdir(folder)).filter((name) => BACKUP_ID.test(name)).sort();
    // O mesmo texto que o backup mais novo ja guarda (outro processo gravou antes e este so o viu depois) nao se guarda de novo.
    const newest = existing.at(-1);
    if (newest?.endsWith(`.${hash}.bak`) && (await readFile(join(folder, newest), "utf8")) === text) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFile(join(folder, `${stamp}.${hash}.bak`), text, "utf8");
    const names = (await readdir(folder)).filter((name) => BACKUP_ID.test(name)).sort();
    for (const old of names.slice(0, Math.max(0, names.length - this.retention))) {
      await rm(join(folder, old), { force: true });
    }
  }

  /** Escreve em arquivo temporario e renomeia: quem le (o agente) nunca ve o arquivo pela metade. */
  private async atomicWrite(path: string, text: string): Promise<void> {
    const target = join(this.dir, normalize(path));
    if (!target.startsWith(this.dir + sep)) throw new AgentFileInputError("Caminho fora da pasta.");
    await this.assertInside(dirname(target));
    // O alvo que virou um link (depois da leitura da pasta) nao e gravado: o rename o trocaria, mas quem le o seguiria antes.
    const info = await lstat(target).catch(() => undefined);
    if (info?.isSymbolicLink()) throw new AgentFileInputError("O arquivo virou um link; a edição foi recusada.");
    await mkdir(dirname(target), { recursive: true });
    await this.assertInside(dirname(target));
    // Nome sorteado, nao o PID: a API e o worker escrevem na mesma pasta de containers diferentes, que repetem os PIDs.
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, text, "utf8");
    await rename(temporary, target);
  }

  /**
   * O caminho (ou o ancestral mais proximo que existe) resolve, com links e tudo, para dentro da pasta. A pasta em si pode
   * ser um link (um volume montado); o que nao pode e uma pasta de dentro dela apontar para fora.
   */
  private async assertInside(absolute: string): Promise<void> {
    let root: string;
    try {
      root = await realpath(this.dir);
    } catch (error) {
      // A pasta ainda nao existe (ou sumiu): nada dentro dela pode ser um link. A leitura marca tudo como sumido.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    let probe = absolute;
    for (;;) {
      try {
        const real = await realpath(probe);
        if (real !== root && !real.startsWith(root + sep)) throw new AgentFileInputError("Caminho fora da pasta.");
        return;
      } catch (error) {
        if (error instanceof AgentFileInputError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        const parent = dirname(probe);
        if (parent === probe) throw new AgentFileInputError("Caminho fora da pasta.");
        probe = parent;
      }
    }
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private logError(error: unknown): void {
    console.error("[AgentFilesService] falha ao ler a pasta de skills e agentes", error);
  }
}
