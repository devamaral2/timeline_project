import { chmodSync, closeSync, mkdirSync, openSync, readdirSync, statSync, type Dirent } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * Os bancos, os auxiliares (`-wal`, `-shm`) e as copias so sao lidos e gravados pelo usuario do servico, numa pasta so
 * dele. Vale para o que nasce agora e para o que ja existe, corrigido a cada abertura (o `fsGroup` do Kubernetes pode
 * mudar os modos ao montar o volume). A mascara (`umask`) do processo nao e mexida: o modo e dado arquivo por arquivo.
 */
const FILE_MODE = 0o600;
const FOLDER_MODE = 0o700;
/** As pastas em que o `rollback-data.sh` guarda, no volume, os bancos que uma volta de release substituiu. */
const SET_ASIDE_FOLDER = /^guardado-/;

export type PermissionLog = (message: string) => void;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * Deixa o modo como pedido. Quem nao e dono do arquivo nao pode muda-lo (a raiz de um volume costuma ser do root): a
 * abertura registra e segue. Um auxiliar que sumiu no caminho (outro processo fechou o banco) nao e problema.
 */
function restrict(path: string, mode: number, log: PermissionLog): void {
  try {
    if ((statSync(path).mode & 0o7777) !== mode) chmodSync(path, mode);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return;
    log(`Nao deu para deixar ${path} so para o dono (${codeOf(error)}); sigo com o modo que ja tem.`);
  }
}

/**
 * Cria, ja com o modo certo, o arquivo que o SQLite vai preencher (um banco novo ou o destino de um `VACUUM INTO`, que
 * aceita um arquivo vazio). Nunca abre um que ja existe: fechar qualquer descritor de um banco solta as travas POSIX que
 * o SQLite do mesmo processo tem nele. Devolve se o arquivo foi criado aqui.
 */
export function createPrivateFile(path: string): boolean {
  try {
    closeSync(openSync(path, "wx", FILE_MODE));
    return true;
  } catch (error) {
    if (codeOf(error) === "EEXIST") return false;
    throw error;
  }
}

export function createPrivateFolder(path: string): void {
  mkdirSync(path, { recursive: true, mode: FOLDER_MODE });
}

/** Os arquivos da pasta cujo nome comeca pelo do banco: ele, os auxiliares e as copias ao lado. */
function restrictFilesOf(folder: string, name: string, entries: readonly Dirent[], log: PermissionLog): void {
  for (const entry of entries) {
    if (entry.isFile() && entry.name.startsWith(name)) restrict(join(folder, entry.name), FILE_MODE, log);
  }
}

function entriesOf(folder: string, log: PermissionLog): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    log(`Nao deu para listar ${folder} (${codeOf(error)}); os modos do que ha nela ficam como estao.`);
    return [];
  }
}

/**
 * Antes de o SQLite abrir o banco: o arquivo principal ja precisa estar certo, porque o `-wal` e o `-shm` nascem com o
 * modo dele. A API e o worker fazem isto no mesmo arquivo, e as operacoes podem repetir e cruzar sem problema.
 */
export function protectDatabaseFiles(path: string, log: PermissionLog): void {
  const folder = dirname(path);
  createPrivateFolder(folder);
  restrict(folder, FOLDER_MODE, log);
  if (!createPrivateFile(path)) restrict(path, FILE_MODE, log);

  const name = basename(path);
  const entries = entriesOf(folder, log);
  restrictFilesOf(folder, name, entries, log);
  for (const entry of entries) {
    if (!entry.isDirectory() || !SET_ASIDE_FOLDER.test(entry.name)) continue;
    const aside = join(folder, entry.name);
    restrict(aside, FOLDER_MODE, log);
    restrictFilesOf(aside, name, entriesOf(aside, log), log);
  }
}
