/**
 * The `bash` tool, adapted from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/bash.js and dist/utils/shell.js (MIT License,
 * Copyright (c) Mario Zechner and the pi contributors). What the product adds: a time limit with a default, the whole process tree
 * dies on cancellation and on timeout, the destructive commands of `permission-gate.ts` are refused before anything runs, and the
 * command never sees the secrets of the service (`safe-env.ts`).
 */
import { spawn } from "node:child_process";
import type { AnyAgentTool } from "@repo/agents/runtime";
import { inheritedEnv } from "../safe-env";
import { OutputAccumulator, type OutputSpill } from "./output";
import type { WorkspacePaths } from "./paths";
import { evaluateBashCommand } from "./permission-gate";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "./truncate";

export const DEFAULT_BASH_TIMEOUT_SECONDS = 120;
export const MAX_BASH_TIMEOUT_SECONDS = 3600;
/** After the shell exits, the pipes may stay open for a background process: this much quiet ends the wait. */
const PIPE_IDLE_MS = 100;

export interface BashToolOptions {
  paths: WorkspacePaths;
  spill: OutputSpill;
  /** The environment the commands inherit from (the allowlist of `safe-env.ts` applies). Default: the process environment. */
  env?: Readonly<Record<string, string | undefined>>;
}

/** Kills the process group of a command started with `detached: true`: the shell and everything it started. */
export function killProcessTree(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export interface BashTool {
  tool: AnyAgentTool;
  /** Kills the commands still running (a run that ended while one was in flight). */
  killRunning(): void;
}

export function createBashTool({ paths, spill, env = process.env }: BashToolOptions): BashTool {
  const alive = new Set<number>();
  const childEnv = { ...inheritedEnv(env), TERM: "dumb", PAGER: "cat", GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0" };
  const tool: AnyAgentTool = {
    name: "bash",
    label: "bash",
    description: `Run a shell command in the working directory and return its output (stdout and stderr together). Output is cut to the last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB, with the path of a file that has the whole text. The command stops after \`timeout\` seconds (default ${DEFAULT_BASH_TIMEOUT_SECONDS}, at most ${MAX_BASH_TIMEOUT_SECONDS}); a long-running server does not belong here. Destructive commands (rm -rf outside /tmp, sudo, git push --force, git reset --hard, ...) are refused. Prefer read, grep, find, ls, edit and write for files.`,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to run" },
        timeout: { type: "number", description: `Seconds before the command is stopped (default ${DEFAULT_BASH_TIMEOUT_SECONDS}, at most ${MAX_BASH_TIMEOUT_SECONDS})` },
      },
      required: ["command"],
    },
    execute: async (_id, params, signal) => {
      const { command, timeout } = params as { command?: unknown; timeout?: unknown };
      if (typeof command !== "string" || command.trim() === "") throw new Error('The argument "command" is required: the shell command to run');
      if (timeout !== undefined && (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0)) throw new Error('The argument "timeout" must be a positive number of seconds');
      const timeoutSeconds = Math.min(timeout ?? DEFAULT_BASH_TIMEOUT_SECONDS, MAX_BASH_TIMEOUT_SECONDS);
      if (signal?.aborted) throw new Error("Command aborted");

      const violation = evaluateBashCommand(command, paths.cwd);
      if (violation) throw new Error(violation.reason);

      const output = new OutputAccumulator(spill);
      // Own process group (`detached`): killing the group reaches the grandchildren too.
      const child = spawn("bash", ["-c", command], { cwd: paths.cwd, env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
      const pid = child.pid;
      if (pid !== undefined) alive.add(pid);

      let timedOut = false;
      let cancelled = false;
      const kill = () => {
        if (pid !== undefined) killProcessTree(pid);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeoutSeconds * 1000);
      const onAbort = () => {
        cancelled = true;
        kill();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const exitCode = await new Promise<number | null>((resolve, reject) => {
        let exited = false;
        let code: number | null = null;
        let settled = false;
        let idle: NodeJS.Timeout | undefined;
        let stdoutDone = false;
        let stderrDone = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (idle) clearTimeout(idle);
          child.stdout.destroy();
          child.stderr.destroy();
          resolve(code);
        };
        const armIdle = () => {
          if (!exited || settled) return;
          if (idle) clearTimeout(idle);
          idle = setTimeout(finish, PIPE_IDLE_MS);
        };
        const onData = (data: Buffer) => {
          output.append(data);
          armIdle();
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", onData);
        child.stdout.on("end", () => {
          stdoutDone = true;
          if (exited && stderrDone) finish();
        });
        child.stderr.on("end", () => {
          stderrDone = true;
          if (exited && stdoutDone) finish();
        });
        child.on("error", (error) => {
          settled = true;
          reject(error);
        });
        child.on("exit", (exitStatus, exitSignal) => {
          exited = true;
          code = exitStatus ?? (exitSignal ? 128 : 1);
          if (stdoutDone && stderrDone) finish();
          else armIdle();
        });
      }).finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (pid !== undefined) alive.delete(pid);
      });

      const finished = await output.finish(cancelled || timedOut ? "" : "(no output)");
      const status = (text: string) => (finished.text ? `${finished.text}\n\n${text}` : text);
      if (cancelled) throw new Error(status("Command aborted"));
      if (timedOut) throw new Error(status(`Command timed out after ${timeoutSeconds} seconds`));
      if (exitCode !== 0) throw new Error(status(`Command exited with code ${exitCode}`));
      return { content: [{ type: "text" as const, text: finished.text }], details: { exitCode: 0, ...(finished.fullOutputPath ? { fullOutputPath: finished.fullOutputPath } : {}) } };
    },
  };
  return {
    tool,
    killRunning() {
      for (const pid of alive) killProcessTree(pid);
      alive.clear();
    },
  };
}
