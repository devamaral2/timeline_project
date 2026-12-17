/**
 * Ported from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/truncate.js (MIT License,
 * Copyright (c) Mario Zechner and the pi contributors). Adapted to TypeScript; behavior unchanged.
 *
 * Truncation of tool output, with two independent limits (whichever is hit first wins): 2000 lines and 50 KB. It never
 * returns a partial line, except when the last line of a tail cut alone exceeds the byte limit.
 */
export const DEFAULT_MAX_LINES = 2000;
export const DEFAULT_MAX_BYTES = 50 * 1024;
/** The longest line of a grep match. */
export const GREP_MAX_LINE_LENGTH = 500;

export interface TruncationOptions {
  maxLines?: number;
  maxBytes?: number;
}

export interface TruncationResult {
  content: string;
  truncated: boolean;
  truncatedBy: "lines" | "bytes" | null;
  totalLines: number;
  totalBytes: number;
  outputLines: number;
  outputBytes: number;
  /** The tail cut kept only the end of the last line, which alone exceeded the byte limit. */
  lastLinePartial: boolean;
  /** The head cut found a first line larger than the byte limit, so it returned nothing. */
  firstLineExceedsLimit: boolean;
  maxLines: number;
  maxBytes: number;
}

function splitLinesForCounting(content: string): string[] {
  if (content.length === 0) return [];
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  return lines;
}

const isBlankLine = (line: string): boolean => line.trim().length === 0;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function untouched(content: string, totalLines: number, totalBytes: number, maxLines: number, maxBytes: number): TruncationResult {
  return {
    content,
    truncated: false,
    truncatedBy: null,
    totalLines,
    totalBytes,
    outputLines: totalLines,
    outputBytes: totalBytes,
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

/** Keeps the first lines/bytes: for file reads, where the beginning matters. */
export function truncateHead(content: string, options: TruncationOptions = {}): TruncationResult {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const lines = splitLinesForCounting(content);
  const totalLines = lines.length;

  if (totalLines <= maxLines && totalBytes <= maxBytes) return untouched(content, totalLines, totalBytes, maxLines, maxBytes);

  if (Buffer.byteLength(lines[0] ?? "", "utf-8") > maxBytes) {
    return {
      content: "",
      truncated: true,
      truncatedBy: "bytes",
      totalLines,
      totalBytes,
      outputLines: 0,
      outputBytes: 0,
      lastLinePartial: false,
      firstLineExceedsLimit: true,
      maxLines,
      maxBytes,
    };
  }

  const output: string[] = [];
  let outputBytes = 0;
  let truncatedBy: "lines" | "bytes" = "lines";
  for (let i = 0; i < lines.length && i < maxLines; i++) {
    const line = lines[i] as string;
    const lineBytes = Buffer.byteLength(line, "utf-8") + (i > 0 ? 1 : 0);
    if (outputBytes + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      break;
    }
    output.push(line);
    outputBytes += lineBytes;
  }
  if (output.length >= maxLines && outputBytes <= maxBytes) truncatedBy = "lines";

  const text = output.join("\n");
  return {
    content: text,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: output.length,
    outputBytes: Buffer.byteLength(text, "utf-8"),
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

/** Keeps the last lines/bytes: for command output, where the error and the final result are at the end. */
export function truncateTail(content: string, options: TruncationOptions = {}): TruncationResult {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const lines = splitLinesForCounting(content);
  const totalLines = lines.length;

  if (totalLines <= maxLines && totalBytes <= maxBytes) return untouched(content, totalLines, totalBytes, maxLines, maxBytes);

  const output: string[] = [];
  let outputBytes = 0;
  let truncatedBy: "lines" | "bytes" = "lines";
  let lastLinePartial = false;
  for (let i = lines.length - 1; i >= 0 && output.length < maxLines; i--) {
    const line = lines[i] as string;
    const lineBytes = Buffer.byteLength(line, "utf-8") + (output.length > 0 ? 1 : 0);
    if (outputBytes + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      // A line that alone passes the limit, with nothing (or only blank lines) after it: keep the end of that line.
      const remainingBytes = maxBytes - outputBytes - (output.length > 0 ? 1 : 0);
      if (output.length === 0 || (!isBlankLine(line) && output.every(isBlankLine) && remainingBytes > 0)) {
        const partial = truncateStringToBytesFromEnd(line, remainingBytes);
        output.unshift(partial);
        outputBytes += lineBytes - Buffer.byteLength(line, "utf-8") + Buffer.byteLength(partial, "utf-8");
        lastLinePartial = true;
      }
      break;
    }
    output.unshift(line);
    outputBytes += lineBytes;
  }
  if (output.length >= maxLines && outputBytes <= maxBytes) truncatedBy = "lines";

  const text = output.join("\n");
  return {
    content: text,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: output.length,
    outputBytes: Buffer.byteLength(text, "utf-8"),
    lastLinePartial,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

/** The end of `text` within `maxBytes`, starting on a UTF-8 character boundary. */
function truncateStringToBytesFromEnd(text: string, maxBytes: number): string {
  const buffer = Buffer.from(text, "utf-8");
  if (buffer.length <= maxBytes) return text;
  let start = buffer.length - maxBytes;
  while (start < buffer.length && ((buffer[start] as number) & 0xc0) === 0x80) start++;
  return buffer.subarray(start).toString("utf-8");
}

/** Cuts one line to `maxChars` characters and marks it: for grep matches. */
export function truncateLine(line: string, maxChars: number = GREP_MAX_LINE_LENGTH): { text: string; wasTruncated: boolean } {
  if (line.length <= maxChars) return { text: line, wasTruncated: false };
  return { text: `${sliceHead(line, maxChars)}... [truncated]`, wasTruncated: true };
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** At most the first `maxUnits` UTF-16 code units, without splitting a surrogate pair. */
export function sliceHead(text: string, maxUnits: number): string {
  const end = Math.max(0, maxUnits);
  return isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end)) ? text.slice(0, end - 1) : text.slice(0, end);
}
