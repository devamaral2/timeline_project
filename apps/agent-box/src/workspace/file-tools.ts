/**
 * The `read`, `edit` and `write` tools, adapted from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/read.js, edit.js and
 * write.js (MIT License, Copyright (c) Mario Zechner and the pi contributors), with the rules of the product: every path is
 * confined to the workspace, `edit` and `write` need a read first (`read-ledger.ts`), and the writes of one file go one at a time.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, relative } from "node:path";
import { applyEditsToNormalizedContent, applyReplacementsToOriginal, type Edit, normalizeToLF, splitBom } from "./edit-diff";
import { withFileMutationQueue } from "./file-mutation-queue";
import type { WorkspacePaths } from "./paths";
import { evaluateProtectedPath } from "./permission-gate";
import { type ReadLedger, stateOf } from "./read-ledger";
import type { BoxTool, ToolResult } from "./tool";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "./truncate";

export interface FileToolsContext {
  paths: WorkspacePaths;
  ledger: ReadLedger;
}

const textResult = (text: string) => ({ content: [{ type: "text" as const, text }], details: null });

const aborted = () => new Error("Operation aborted");

const asNumber = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

function pathArgument(params: unknown): string {
  const value = (params as { path?: unknown } | null | undefined)?.path;
  if (typeof value !== "string" || value.trim() === "") throw new Error('The argument "path" is required: the path of the file, relative to the working directory or absolute inside the workspace');
  return value;
}

/** A file with a NUL byte in its first 8 KB is binary: its text would only waste context. */
const looksBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8192).includes(0);

/** The image types the model can look at, by extension: `read` returns them as an image, not as text. */
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
/** A bigger image would not fit the model's input; the answer says how to make it smaller. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const imageResult = (bytes: Buffer, mimeType: string, name: string): ToolResult => ({
  content: [
    { type: "text", text: `Read image file [${mimeType}]: ${name}` },
    { type: "image", data: bytes.toString("base64"), mimeType },
  ],
  details: null,
});

export function createReadTool({ paths, ledger }: FileToolsContext): BoxTool {
  return {
    name: "read",
    label: "read",
    description: `Read the contents of a text file. Output is cut at ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever comes first); use offset and limit to read the rest, continuing with offset until you have all of it. A file must be read before it is edited.`,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path of the file to read (relative to the working directory, or absolute inside the workspace)" },
        offset: { type: "number", description: "Line to start reading from (1-indexed)" },
        limit: { type: "number", description: "Maximum number of lines to read" },
      },
      required: ["path"],
    },
    execute: async (_id, params, signal) => {
      const input = pathArgument(params);
      const offset = asNumber((params as { offset?: unknown }).offset);
      const limit = asNumber((params as { limit?: unknown }).limit);
      if (signal?.aborted) throw aborted();
      const path = await paths.resolve(input, "read");
      const info = await stat(path).catch(() => {
        throw new Error(`Path not found: ${input}`);
      });
      if (info.isDirectory()) throw new Error(`${input} is a directory: list it with ls instead of read.`);
      const bytes = await readFile(path);
      if (signal?.aborted) throw aborted();
      const imageType = IMAGE_TYPES[extname(path).toLowerCase()];
      if (imageType) {
        if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`${input} is an image of ${formatSize(bytes.length)}, over the ${formatSize(MAX_IMAGE_BYTES)} limit. Make it smaller with bash (convert, magick) and read the result.`);
        return imageResult(bytes, imageType, input);
      }
      if (looksBinary(bytes)) throw new Error(`${input} looks like a binary file (${formatSize(bytes.length)}) and was not read. Use bash (file, xxd, head -c) to inspect it.`);
      // The edit rules look at the whole file, whatever part the model asked for.
      ledger.record(path, stateOf(bytes));

      const allLines = bytes.toString("utf-8").split("\n");
      const startLine = offset ? Math.max(0, Math.floor(offset) - 1) : 0;
      const startDisplay = startLine + 1;
      if (startLine >= allLines.length) throw new Error(`Offset ${offset} is beyond end of file (${allLines.length} lines total)`);
      const endLine = limit === undefined ? undefined : Math.min(startLine + Math.floor(limit), allLines.length);
      const selected = allLines.slice(startLine, endLine).join("\n");
      const cut = truncateHead(selected);

      if (cut.firstLineExceedsLimit) {
        const size = formatSize(Buffer.byteLength(allLines[startLine] as string, "utf-8"));
        return textResult(`[Line ${startDisplay} is ${size}, over the ${formatSize(DEFAULT_MAX_BYTES)} limit. Use bash: sed -n '${startDisplay}p' ${input} | head -c ${DEFAULT_MAX_BYTES}]`);
      }
      if (cut.truncated) {
        const endDisplay = startDisplay + cut.outputLines - 1;
        const by = cut.truncatedBy === "lines" ? "" : ` (${formatSize(DEFAULT_MAX_BYTES)} limit)`;
        return textResult(`${cut.content}\n\n[Showing lines ${startDisplay}-${endDisplay} of ${allLines.length}${by}. Use offset=${endDisplay + 1} to continue.]`);
      }
      if (endLine !== undefined && endLine < allLines.length) {
        return textResult(`${cut.content}\n\n[${allLines.length - endLine} more lines in file. Use offset=${endLine + 1} to continue.]`);
      }
      return textResult(cut.content);
    },
  };
}

/** Models send `edits` as a list, as a JSON string or as a single pair; `old_text`/`new_text` at the top level also work. */
function readEdits(params: unknown): Edit[] {
  const record = (params ?? {}) as Record<string, unknown>;
  let raw: unknown = record.edits;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = undefined;
    }
  }
  const list: unknown[] = Array.isArray(raw) ? [...raw] : raw && typeof raw === "object" ? [raw] : [];
  if (typeof record.old_text === "string" && typeof record.new_text === "string") list.push({ old_text: record.old_text, new_text: record.new_text });
  const edits = list.map((entry) => {
    const pair = (entry ?? {}) as Record<string, unknown>;
    if (typeof pair.old_text !== "string" || typeof pair.new_text !== "string") {
      throw new Error('Each edit needs "old_text" (the exact text to replace) and "new_text" (what goes in its place), both strings.');
    }
    return { oldText: pair.old_text, newText: pair.new_text };
  });
  if (edits.length === 0) throw new Error('The edit has nothing to replace: pass "edits" with at least one { old_text, new_text }.');
  return edits;
}

export function createEditTool({ paths, ledger }: FileToolsContext): BoxTool {
  return {
    name: "edit",
    label: "edit",
    description:
      "Edit one file by exact text replacement. The file must have been read in this run, and unchanged on disk since. Each edits[].old_text must match exactly one place in the file (include surrounding lines to make it unique) and the edits must not overlap; all of them are matched against the original file, not one after another. The match tolerates curly quotes, dashes and trailing spaces.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path of the file to edit" },
        edits: {
          type: "array",
          description: "One or more replacements, matched against the original file. Merge changes that touch the same or nearby lines into one edit.",
          items: {
            type: "object",
            properties: {
              old_text: { type: "string", description: "The exact text to replace. It must appear once in the file." },
              new_text: { type: "string", description: "The text that takes its place." },
            },
            required: ["old_text", "new_text"],
          },
        },
      },
      required: ["path", "edits"],
    },
    execute: async (_id, params, signal) => {
      const input = pathArgument(params);
      const edits = readEdits(params);
      const path = await paths.resolve(input, "write");
      const protectedPath = evaluateProtectedPath("edit", relative(paths.root, path), paths.root);
      if (protectedPath) throw new Error(protectedPath.reason);
      return withFileMutationQueue(path, async () => {
        if (signal?.aborted) throw aborted();
        const info = await stat(path).catch(() => undefined);
        if (!info?.isFile()) throw new Error(`Could not edit ${input}: the file does not exist. To create a file use write.`);
        // The check runs inside the queue, right before the write: a read or an edit that ran ahead of this one is already counted.
        await ledger.assertCanChange("edit", path, input);
        const buffer = await readFile(path);
        const { bom, text } = splitBom(buffer.toString("utf-8"));
        const normalized = normalizeToLF(text);
        const { newContent, replacements } = applyEditsToNormalizedContent(normalized, edits, input);
        // Splice into the original text so the lines the edit did not touch keep their line endings.
        const finalContent = bom + (text === normalized ? newContent : applyReplacementsToOriginal(text, replacements));
        if (signal?.aborted) throw aborted();
        await writeFile(path, finalContent, "utf-8");
        ledger.record(path, stateOf(Buffer.from(finalContent, "utf-8")));
        const firstChanged = normalized.slice(0, (replacements[0]?.matchIndex ?? 0)).split("\n").length;
        return textResult(`Edited ${input}: ${edits.length} replacement${edits.length === 1 ? "" : "s"} (first change at line ${firstChanged}).`);
      });
    },
  };
}

export function createWriteTool({ paths, ledger }: FileToolsContext): BoxTool {
  return {
    name: "write",
    label: "write",
    description:
      "Write a whole file: creates it (and its folders) or replaces it. Use it for new files and complete rewrites; for a targeted change use edit. Replacing a file that exists needs a read of it first in this run.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path of the file to write" },
        content: { type: "string", description: "The whole content of the file" },
      },
      required: ["path", "content"],
    },
    execute: async (_id, params, signal) => {
      const input = pathArgument(params);
      const content = (params as { content?: unknown }).content;
      if (typeof content !== "string") throw new Error('The argument "content" is required: the whole text of the file');
      const path = await paths.resolve(input, "write");
      const protectedPath = evaluateProtectedPath("write", relative(paths.root, path), paths.root);
      if (protectedPath) throw new Error(protectedPath.reason);
      return withFileMutationQueue(path, async () => {
        if (signal?.aborted) throw aborted();
        const info = await stat(path).catch(() => undefined);
        if (info?.isDirectory()) throw new Error(`${input} is a directory: write needs the path of a file.`);
        await ledger.assertCanChange("write", path, input);
        await mkdir(dirname(path), { recursive: true });
        if (signal?.aborted) throw aborted();
        await writeFile(path, content, "utf-8");
        ledger.record(path, stateOf(Buffer.from(content, "utf-8")));
        return textResult(`Wrote ${input} (${formatSize(Buffer.byteLength(content, "utf-8"))}).`);
      });
    },
  };
}
