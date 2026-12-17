/**
 * The rule "read before you edit" (pi-toolcraft, src/edit-safety.ts): `edit` and `write` only touch an existing file that this run
 * has read, and only while it is still what the read saw. Without it, a model edits from memory or from a stale view and wipes out
 * what a person or a command changed in between. The ledger lives as long as the run: a resumed run starts empty and reads again.
 */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";

export interface FileState {
  size: number;
  hash: string;
}

/** What a file is on disk now, or `undefined` when it is missing or is not a regular file. The modification time does not count. */
export async function readDiskState(path: string): Promise<FileState | undefined> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return undefined;
    const bytes = await readFile(path);
    return { size: info.size, hash: createHash("sha256").update(bytes).digest("hex") };
  } catch {
    return undefined;
  }
}

export const stateOf = (bytes: Buffer): FileState => ({ size: bytes.length, hash: createHash("sha256").update(bytes).digest("hex") });

export class ReadLedger {
  private readonly known = new Map<string, FileState>();

  /** The file was read (a partial read counts) or written by a tool of this run. */
  record(path: string, state: FileState): void {
    this.known.set(path, state);
  }

  /**
   * Throws, with what to do, unless `path` may be changed: a file that does not exist yet is free; one that exists must have been
   * read and must be unchanged since. `displayPath` is the path as the model wrote it.
   */
  async assertCanChange(tool: "edit" | "write", path: string, displayPath: string): Promise<void> {
    const current = await readDiskState(path);
    if (!current) return;
    const recorded = this.known.get(path);
    const read = `Read it first with read(${JSON.stringify({ path: displayPath })}) (a partial read with offset and limit counts), then retry the ${tool}.`;
    if (!recorded) throw new Error(`Blocked ${tool} on "${displayPath}": the file exists but has not been read in this run. ${read}`);
    if (recorded.size !== current.size || recorded.hash !== current.hash) {
      throw new Error(`Blocked ${tool} on "${displayPath}": the file changed on disk since it was last read. Read it again with read(${JSON.stringify({ path: displayPath })}) and then retry the ${tool}.`);
    }
  }
}
