/**
 * Adapted from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/output-accumulator.js and the output formatting of
 * dist/core/tools/bash.js (MIT License, Copyright (c) Mario Zechner and the pi contributors). Simplified: the accumulator keeps a
 * bounded tail for the model and writes the whole output to a file once it passes the limits.
 */
import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead, truncateTail, type TruncationResult } from "./truncate";

/** The file with the whole text of a long output. Its folder is readable by the confined tools, never writable. */
export interface OutputSpill {
  /** The folder where the files go (it may not exist yet). */
  readonly dir: string;
  /** Opens a new file in the folder. */
  open(prefix: string): Promise<{ path: string; stream: WriteStream }>;
}

export function createOutputSpill(dir: string): OutputSpill {
  let counter = 0;
  return {
    dir,
    async open(prefix) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      counter += 1;
      const path = join(dir, `${prefix}-${String(counter).padStart(3, "0")}.log`);
      return { path, stream: createWriteStream(path, { mode: 0o600 }) };
    },
  };
}

/**
 * Cuts a text past the limits of the other tools (2000 lines or 50 KB), keeping the head and writing the whole text to a file that
 * `read` reaches: a huge page or screen tree does not fill the context of the model.
 */
export async function cappedText(text: string, spill: OutputSpill, prefix: string): Promise<string> {
  const cut = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (!cut.truncated) return text;
  const { path, stream } = await spill.open(prefix);
  await new Promise<void>((done) => stream.end(text, done));
  return `${cut.content}\n\n[Showing the first ${cut.outputLines} of ${cut.totalLines} lines (${formatSize(cut.outputBytes)} of ${formatSize(cut.totalBytes)}). Full output: ${path}]`;
}

/** The file with the whole output stops growing here: a command that never ends must not fill the disk. */
export const MAX_SPILL_BYTES = 64 * 1024 * 1024;

export interface FinishedOutput {
  /** What goes to the model: the last 2000 lines / 50 KB, and when there is more, where the whole text is. */
  text: string;
  truncated: boolean;
  /** The file with the whole output, when it was long. */
  fullOutputPath?: string;
}

export class OutputAccumulator {
  private readonly decoder = new TextDecoder();
  private readonly rawChunks: Buffer[] = [];
  private tail = "";
  private totalBytes = 0;
  private newlines = 0;
  private openLine = false;
  private file: Promise<{ path: string; stream: WriteStream }> | undefined;
  private written = 0;
  private fileCapped = false;
  private lastLineBytes = 0;

  constructor(
    private readonly spill: OutputSpill,
    private readonly prefix = "bash",
  ) {}

  append(data: Buffer): void {
    this.totalBytes += data.length;
    const text = this.decoder.decode(data, { stream: true });
    this.tail += text;
    // Only the end matters for the model; two windows of margin are enough for the cut to find whole lines.
    if (this.tail.length > DEFAULT_MAX_BYTES * 4) this.tail = this.tail.slice(-DEFAULT_MAX_BYTES * 2);
    this.countLines(text);
    if (this.file || this.totalBytes > DEFAULT_MAX_BYTES || this.newlines > DEFAULT_MAX_LINES) {
      this.writeToFile(data);
    } else {
      this.rawChunks.push(data);
    }
  }

  private countLines(text: string): void {
    if (text.length === 0) return;
    const lastBreak = text.lastIndexOf("\n");
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) this.newlines += 1;
    this.lastLineBytes = lastBreak === -1 ? this.lastLineBytes + Buffer.byteLength(text) : Buffer.byteLength(text.slice(lastBreak + 1));
    this.openLine = !text.endsWith("\n");
  }

  private writeToFile(data: Buffer): void {
    this.file ??= this.spill.open(this.prefix).then((opened) => {
      for (const chunk of this.rawChunks.splice(0)) this.write(opened.stream, chunk);
      return opened;
    });
    void this.file.then(({ stream }) => this.write(stream, data)).catch(() => undefined);
  }

  private write(stream: WriteStream, data: Buffer): void {
    if (this.fileCapped) return;
    if (this.written + data.length > MAX_SPILL_BYTES) {
      stream.write(data.subarray(0, MAX_SPILL_BYTES - this.written));
      stream.write(`\n[output file capped at ${formatSize(MAX_SPILL_BYTES)}]\n`);
      this.written = MAX_SPILL_BYTES;
      this.fileCapped = true;
      return;
    }
    this.written += data.length;
    stream.write(data);
  }

  /** Closes the file and cuts the output. Call once, after the process is gone. */
  async finish(emptyText = "(no output)"): Promise<FinishedOutput> {
    this.tail += this.decoder.decode();
    const opened = await this.file?.catch(() => undefined);
    if (opened) await new Promise<void>((done) => opened.stream.end(done));
    const totalLines = this.newlines + (this.openLine ? 1 : 0);
    const cut = truncateTail(this.tail, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
    const truncated = totalLines > DEFAULT_MAX_LINES || this.totalBytes > DEFAULT_MAX_BYTES;
    if (!truncated) return { text: cut.content || emptyText, truncated: false };

    const where = opened ? `Full output: ${opened.path}` : "The full output could not be saved";
    return { text: `${cut.content}\n\n${this.notice(cut, totalLines, where)}`, truncated: true, ...(opened ? { fullOutputPath: opened.path } : {}) };
  }

  private notice(cut: TruncationResult, totalLines: number, where: string): string {
    const end = totalLines;
    const start = Math.max(1, end - cut.outputLines + 1);
    if (cut.lastLinePartial) return `[Showing the last ${formatSize(cut.outputBytes)} of line ${start} (the line is ${formatSize(this.lastLineBytes)}). ${where}]`;
    if (this.totalBytes > DEFAULT_MAX_BYTES && cut.truncatedBy === "bytes") return `[Showing lines ${start}-${end} of ${totalLines} (${formatSize(DEFAULT_MAX_BYTES)} limit). ${where}]`;
    return `[Showing lines ${start}-${end} of ${totalLines}. ${where}]`;
  }
}
