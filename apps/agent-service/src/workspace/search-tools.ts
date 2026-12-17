/**
 * The `grep`, `find` and `ls` tools, adapted from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/grep.js, find.js and ls.js
 * (MIT License, Copyright (c) Mario Zechner and the pi contributors). `grep` runs ripgrep and `find` runs fd (the image installs both;
 * neither follows symbolic links, so a link that points out of the workspace leads nowhere). The path of each one is confined to the
 * workspace. Simplified: no Windows branches and no download of the binaries.
 */
import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import type { AnyAgentTool } from "@repo/agents/runtime";
import type { WorkspacePaths } from "./paths";
import { DEFAULT_MAX_BYTES, formatSize, GREP_MAX_LINE_LENGTH, truncateHead, truncateLine } from "./truncate";

const textResult = (text: string) => ({ content: [{ type: "text" as const, text }], details: null });
const aborted = () => new Error("Operation aborted");
const posix = (path: string): string => path.split(sep).join("/");

const optionalString = (params: unknown, name: string): string | undefined => {
  const value = (params as Record<string, unknown> | null | undefined)?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};
const optionalNumber = (params: unknown, name: string): number | undefined => {
  const value = (params as Record<string, unknown> | null | undefined)?.[name];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};
const optionalBoolean = (params: unknown, name: string): boolean => (params as Record<string, unknown> | null | undefined)?.[name] === true;

/** Runs a search binary and hands each output line to `onLine`; `onLine` returns true to stop early. Rejects with stderr on failure. */
function runSearch(
  command: string,
  args: string[],
  cwd: string,
  signal: AbortSignal | undefined,
  onLine: (line: string) => boolean | undefined,
): Promise<{ stoppedEarly: boolean }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted());
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } });
    const lines = createInterface({ input: child.stdout });
    let stderr = "";
    let stoppedEarly = false;
    let wasAborted = false;
    const onAbort = () => {
      wasAborted = true;
      child.kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    lines.on("line", (line) => {
      if (stoppedEarly) return;
      if (onLine(line)) {
        stoppedEarly = true;
        child.kill();
      }
    });
    child.on("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(`Failed to run ${command}: ${error.message}${(error as NodeJS.ErrnoException).code === "ENOENT" ? ` (is ${command} installed?)` : ""}`));
    });
    child.on("close", (code) => {
      lines.close();
      signal?.removeEventListener("abort", onAbort);
      if (wasAborted) return reject(aborted());
      if (!stoppedEarly && code !== 0 && code !== 1) return reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
      if (!stoppedEarly && code === 1 && stderr.trim() !== "" && command !== "rg") return reject(new Error(stderr.trim()));
      resolve({ stoppedEarly });
    });
  });
}

const decodeRgText = (data: { text?: string; bytes?: string } | undefined): string =>
  typeof data?.text === "string" ? data.text : typeof data?.bytes === "string" ? Buffer.from(data.bytes, "base64").toString("utf-8") : "";

const GREP_DEFAULT_LIMIT = 100;

export function createGrepTool(paths: WorkspacePaths): AnyAgentTool {
  return {
    name: "grep",
    label: "grep",
    description: `Search file contents with ripgrep. Returns matching lines with the file and line number. Respects .gitignore. Output is cut at ${GREP_DEFAULT_LIMIT} matches or ${DEFAULT_MAX_BYTES / 1024}KB, and long lines at ${GREP_MAX_LINE_LENGTH} characters.`,
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Search pattern (regex, or a literal string with literal: true)" },
        path: { type: "string", description: "Directory or file to search (default: the working directory)" },
        glob: { type: "string", description: "Filter files by glob relative to the path, for example 'src/**/*.ts'; without '/', like '*.ts', it matches file names at any depth" },
        ignoreCase: { type: "boolean", description: "Case-insensitive search (default: false)" },
        literal: { type: "boolean", description: "Treat the pattern as a literal string (default: false)" },
        context: { type: "number", description: "Lines to show before and after each match (default: 0)" },
        limit: { type: "number", description: `Maximum number of matches (default: ${GREP_DEFAULT_LIMIT})` },
      },
      required: ["pattern"],
    },
    execute: async (_id, params, signal) => {
      const pattern = optionalString(params, "pattern");
      if (!pattern) throw new Error('The argument "pattern" is required');
      const searchPath = await paths.resolve(optionalString(params, "path") ?? ".", "read");
      const info = await stat(searchPath).catch(() => {
        throw new Error(`Path not found: ${optionalString(params, "path") ?? "."}`);
      });
      const isDirectory = info.isDirectory();
      const context = Math.max(0, Math.floor(optionalNumber(params, "context") ?? 0));
      const limit = Math.max(1, Math.floor(optionalNumber(params, "limit") ?? GREP_DEFAULT_LIMIT));
      const glob = optionalString(params, "glob");

      // --no-config: the contract of the tool must not depend on a RIPGREP_CONFIG_PATH in the environment.
      const args = ["--no-config", "--json", "--line-number", "--color=never", "--hidden", "--glob", "!.git"];
      if (optionalBoolean(params, "ignoreCase")) args.push("--ignore-case");
      if (optionalBoolean(params, "literal")) args.push("--fixed-strings");
      if (glob) args.push("--glob", glob.replace(/^(!?)(?:\.\/)+/, "$1"));
      if (context > 0) args.push("--context", String(context));
      args.push("--", pattern, isDirectory ? "." : searchPath);

      const out: string[] = [];
      let bytes = 0;
      let matches = 0;
      let linesTruncated = false;
      let limitHit = false;
      let limitReached = false;
      let trailingEnd = 0;
      let lastFile: string | undefined;

      const push = (file: string, lineNumber: number, text: string, isMatch: boolean) => {
        lastFile = file;
        const shown = isDirectory ? posix(relative(searchPath, join(searchPath, file))) : posix(relative(paths.root, file));
        const cut = truncateLine(text.replace(/\r?\n?$/, ""));
        if (cut.wasTruncated) linesTruncated = true;
        const line = isMatch ? `${shown}:${lineNumber}: ${cut.text}` : `${shown}-${lineNumber}- ${cut.text}`;
        if (bytes <= DEFAULT_MAX_BYTES + 1) out.push(line);
        bytes += Buffer.byteLength(line, "utf-8") + 1;
      };

      await runSearch("rg", args, isDirectory ? searchPath : paths.cwd, signal, (raw) => {
        if (!raw.trim()) return;
        let record: { type?: string; data?: { path?: { text?: string; bytes?: string }; line_number?: number; lines?: { text?: string; bytes?: string } } };
        try {
          record = JSON.parse(raw);
        } catch {
          return;
        }
        const isMatch = record.type === "match";
        if (!isMatch && record.type !== "context") return;
        const file = decodeRgText(record.data?.path);
        const lineNumber = record.data?.line_number;
        if (!file || typeof lineNumber !== "number") return;
        const text = decodeRgText(record.data?.lines);
        if (!limitHit) {
          push(file, lineNumber, text, isMatch);
          if (!isMatch) return;
          matches += 1;
          if (matches >= limit) {
            limitHit = true;
            trailingEnd = lineNumber + context;
          }
          return;
        }
        // After the last allowed match only its trailing context is kept; another match proves the limit cut results off.
        const inWindow = file === lastFile && lineNumber <= trailingEnd;
        if (inWindow) push(file, lineNumber, text, false);
        if (isMatch) limitReached = true;
        return limitReached && !(inWindow && lineNumber < trailingEnd);
      });

      if (matches === 0) return textResult("No matches found");
      const cut = truncateHead(out.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
      const notices: string[] = [];
      if (limitReached) notices.push(`${limit} matches limit reached. Use limit=${limit * 2} for more, or refine the pattern`);
      if (cut.truncated) notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
      if (linesTruncated) notices.push(`Some lines were cut at ${GREP_MAX_LINE_LENGTH} characters. Use read to see the full lines`);
      return textResult(notices.length > 0 ? `${cut.content}\n\n[${notices.join(". ")}]` : cut.content);
    },
  };
}

const FIND_DEFAULT_LIMIT = 1000;

/** `fd` is `fdfind` on Debian and Ubuntu. */
async function fdBinary(): Promise<string> {
  for (const name of ["fd", "fdfind"]) {
    const found = await new Promise<boolean>((resolve) => {
      const child = spawn(name, ["--version"], { stdio: "ignore", env: { PATH: process.env.PATH ?? "" } });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
    if (found) return name;
  }
  throw new Error("fd is not installed (looked for fd and fdfind)");
}

/** Old fd (Debian bookworm ships 8.6) has no `--no-require-git`: ask the binary instead of guessing from the version. */
const requireGitSupport = new Map<string, Promise<boolean>>();
function supportsNoRequireGit(binary: string): Promise<boolean> {
  let known = requireGitSupport.get(binary);
  if (!known) {
    known = new Promise<boolean>((resolve) => {
      let help = "";
      const child = spawn(binary, ["--help"], { stdio: ["ignore", "pipe", "ignore"], env: { PATH: process.env.PATH ?? "" } });
      child.stdout.on("data", (chunk: Buffer) => {
        help += chunk.toString("utf8");
      });
      child.on("error", () => resolve(false));
      child.on("close", () => resolve(help.includes("--no-require-git")));
    });
    requireGitSupport.set(binary, known);
  }
  return known;
}

export function createFindTool(paths: WorkspacePaths): AnyAgentTool {
  return {
    name: "find",
    label: "find",
    description: `Find files by glob. Returns paths relative to the searched directory. Respects .gitignore. Output is cut at ${FIND_DEFAULT_LIMIT} results or ${DEFAULT_MAX_BYTES / 1024}KB.`,
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob relative to the searched directory, for example 'src/**/*.ts'; without '/', like '*.ts', it matches file names at any depth" },
        path: { type: "string", description: "Directory to search (default: the working directory)" },
        limit: { type: "number", description: `Maximum number of results (default: ${FIND_DEFAULT_LIMIT})` },
      },
      required: ["pattern"],
    },
    execute: async (_id, params, signal) => {
      const pattern = optionalString(params, "pattern");
      if (!pattern) throw new Error('The argument "pattern" is required');
      const searchPath = await paths.resolve(optionalString(params, "path") ?? ".", "read");
      const info = await stat(searchPath).catch(() => {
        throw new Error(`Path not found: ${optionalString(params, "path") ?? "."}`);
      });
      if (!info.isDirectory()) throw new Error(`Not a directory: ${optionalString(params, "path")}`);
      const limit = Math.max(1, Math.floor(optionalNumber(params, "limit") ?? FIND_DEFAULT_LIMIT));

      let effective = pattern.replace(/^(?:\.\/)+/, "");
      const isPathPattern = effective.includes("/");
      const ignoreCase = effective === effective.toLowerCase();
      const binary = await fdBinary();
      // `--no-require-git`: the workspace may not be a repository, and .gitignore must still count when it is.
      // Old fd ignores .gitignore outside a repository and has no such flag.
      const args = ["--color=never", "--hidden", "--exclude", ".git", "--glob", "--max-results", String(limit + 1)];
      if (await supportsNoRequireGit(binary)) args.push("--no-require-git");
      if (isPathPattern) {
        args.push("--full-path");
        // fd matches the absolute path: a relative pattern is anchored at the searched directory.
        if (!effective.startsWith("/")) {
          effective = `${searchPath.replace(/\/+$/, "").replace(/[\\*?[\]{}]/g, "\\$&")}/${effective}`;
          if (ignoreCase) args.push("--ignore-case");
        }
      }
      args.push("--", effective, searchPath);

      const stored: string[] = [];
      let count = 0;
      let bytes = 0;
      let limitReached = false;
      await runSearch(binary, args, searchPath, signal, (raw) => {
        const line = raw.replace(/\r$/, "").trim();
        if (!line) return false;
        if (count === limit) {
          limitReached = true;
          return false;
        }
        const result = posix(relative(searchPath, line)) + (line.endsWith("/") ? "/" : "");
        count += 1;
        if (bytes <= DEFAULT_MAX_BYTES + 1) stored.push(result);
        bytes += Buffer.byteLength(result, "utf-8") + 1;
        return false;
      });

      if (count === 0) return textResult("No files found matching pattern");
      const cut = truncateHead(stored.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
      const notices: string[] = [];
      if (limitReached) notices.push(`${limit} results limit reached. Use limit=${limit * 2} for more, or refine the pattern`);
      if (cut.truncated) notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
      return textResult(notices.length > 0 ? `${cut.content}\n\n[${notices.join(". ")}]` : cut.content);
    },
  };
}

const LS_DEFAULT_LIMIT = 500;

export function createLsTool(paths: WorkspacePaths): AnyAgentTool {
  return {
    name: "ls",
    label: "ls",
    description: `List a directory, sorted, with '/' after folders. Includes dotfiles. Output is cut at ${LS_DEFAULT_LIMIT} entries or ${DEFAULT_MAX_BYTES / 1024}KB.`,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Directory to list (default: the working directory)" },
        limit: { type: "number", description: `Maximum number of entries (default: ${LS_DEFAULT_LIMIT})` },
      },
    },
    execute: async (_id, params, signal) => {
      const input = optionalString(params, "path") ?? ".";
      const dir = await paths.resolve(input, "read");
      const limit = Math.max(1, Math.floor(optionalNumber(params, "limit") ?? LS_DEFAULT_LIMIT));
      const info = await stat(dir).catch(() => {
        throw new Error(`Path not found: ${input}`);
      });
      if (!info.isDirectory()) throw new Error(`Not a directory: ${input}`);
      const entries = (await readdir(dir)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      const results: string[] = [];
      let limitReached = false;
      for (const entry of entries) {
        if (signal?.aborted) throw aborted();
        if (results.length >= limit) {
          limitReached = true;
          break;
        }
        const entryInfo = await stat(join(dir, entry)).catch(() => undefined);
        if (!entryInfo) continue;
        results.push(entryInfo.isDirectory() ? `${entry}/` : entry);
      }
      if (results.length === 0) return textResult("(empty directory)");
      const cut = truncateHead(results.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
      const notices: string[] = [];
      if (limitReached) notices.push(`${limit} entries limit reached. Use limit=${limit * 2} for more`);
      if (cut.truncated) notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
      return textResult(notices.length > 0 ? `${cut.content}\n\n[${notices.join(". ")}]` : cut.content);
    },
  };
}
