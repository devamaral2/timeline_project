/**
 * Ported from pi-toolcraft (src/permission-gate.ts and the command parsing of src/bash-command.ts), the owner's own extension
 * for the pi command line. Kept: the list of destructive bash commands, the walk into `bash -c`, `eval` and command lists, and
 * the protected paths of `edit` and `write`. Dropped: the confirmation dialogs (the service has no one to ask: the reason goes
 * back to the model as the result of the tool), the read-only session policy, the pi credential files and the `git stash`
 * suggestion (the owner keeps stashes that must not be touched).
 */
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

export interface PermissionViolation {
  kind: "bash" | "protected-path";
  reason: string;
}

// --- command parsing ---------------------------------------------------------------------------------------------------------

/** Splits a command line at `;`, `&&`, `||`, `|`, `&` and line breaks, outside quotes. */
export function splitCommandSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (let i = 0; i < command.length; i++) {
    const char = command[i] as string;
    if (quote) {
      current += char;
      if (char === quote && command[i - 1] !== "\\") quote = undefined;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === "\\" && i + 1 < command.length) {
      current += char + command[i + 1];
      i++;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === "|&") {
      segments.push(current);
      current = "";
      i++;
      continue;
    }
    if (char === "&") {
      const previous = command[i - 1];
      const next = command[i + 1];
      if (previous === ">" || previous === "<" || next === ">") {
        current += char;
        continue;
      }
      segments.push(current);
      current = "";
      continue;
    }
    if (char === ";" || char === "|" || char === "\n") {
      segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
}

/** The words of one command, without quotes and without redirections. */
export function tokenizeCommandSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  const push = () => {
    if (current.length > 0) {
      tokens.push(current);
      current = "";
    }
  };
  const skipRedirectTarget = (operatorIndex: number): number => {
    let j = operatorIndex + 1;
    if (segment[j] === ">" || segment[j] === "&") j++;
    while (j < segment.length && /\s/.test(segment[j] as string)) j++;
    while (j < segment.length && !/\s/.test(segment[j] as string)) j++;
    return j;
  };
  for (let i = 0; i < segment.length; i++) {
    const char = segment[i] as string;
    if (quote) {
      if (char === quote) {
        quote = undefined;
        continue;
      }
      if (quote === '"' && char === "\\" && i + 1 < segment.length) {
        current += segment[++i];
        continue;
      }
      current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "\\" && i + 1 < segment.length) {
      current += segment[++i];
      continue;
    }
    if (/\s/.test(char)) {
      push();
      continue;
    }
    if (char === ">" || char === "<" || (char === "&" && segment[i + 1] === ">")) {
      // The "2" of "2>/dev/null" is a file descriptor, not an argument.
      if (/^\d+$/.test(current)) current = "";
      push();
      i = skipRedirectTarget(i) - 1;
      continue;
    }
    current += char;
  }
  push();
  return tokens;
}

/** The command that `bash -c <command>` (or `sh -lc`, ...) runs. */
export function shellWrapperInnerCommand(tokens: string[]): string | undefined {
  for (let index = 1; index < tokens.length; index++) {
    const arg = tokens[index] as string;
    if (!arg.startsWith("-") || arg.startsWith("--")) continue;
    if (!arg.slice(1).includes("c")) continue;
    const command = tokens[index + 1];
    return command !== undefined && command.trim().length > 0 ? command : undefined;
  }
  return undefined;
}

// --- destructive bash commands -----------------------------------------------------------------------------------------------

const TEMP_ROOTS = [...new Set(["/tmp", tmpdir()])].map((root) => resolve(root));

function isInsideTempRoot(token: string, cwd: string): boolean {
  // A variable or a substitution can be anything: it does not prove the target is in /tmp.
  if (token.includes("$") || token.includes("`")) return false;
  const expanded = token === "~" ? homedir() : token.startsWith("~/") ? resolve(homedir(), token.slice(2)) : token;
  const target = isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
  return TEMP_ROOTS.some((root) => {
    const rel = relative(root, target);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
}

function bashViolation(command: string, why: string, alternative: string): PermissionViolation {
  return { kind: "bash", reason: `Blocked destructive bash command "${command}": ${why} ${alternative}` };
}

function parseRmArguments(tokens: string[]): { recursive: boolean; force: boolean; targets: string[] } {
  let recursive = false;
  let force = false;
  let afterDoubleDash = false;
  const targets: string[] = [];
  for (const arg of tokens.slice(1)) {
    if (!afterDoubleDash && arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith("--")) {
      if (arg === "--recursive") recursive = true;
      if (arg === "--force") force = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith("-") && arg.length > 1) {
      const letters = arg.slice(1);
      if (/[rR]/.test(letters)) recursive = true;
      if (/f/.test(letters)) force = true;
      continue;
    }
    targets.push(arg);
  }
  return { recursive, force, targets };
}

function checkRm(command: string, tokens: string[], cwd: string): PermissionViolation | undefined {
  const parsed = parseRmArguments(tokens);
  if (!parsed.recursive || !parsed.force || parsed.targets.length === 0) return undefined;
  if (parsed.targets.every((target) => isInsideTempRoot(target, cwd))) return undefined;
  return bashViolation(
    command,
    "recursive delete outside /tmp can erase files that cannot be recovered.",
    "Use a path inside /tmp or remove only the specific files you need.",
  );
}

const XARGS_VALUE_OPTIONS = new Set(["-a", "--arg-file", "-d", "--delimiter", "-E", "--eof", "-I", "--replace", "-L", "--max-lines", "-n", "--max-args", "-P", "--max-procs", "-s", "--max-chars", "--process-slot-var"]);

function xargsInnerTokens(args: string[]): string[] {
  let index = 0;
  while (index < args.length && (args[index] as string).startsWith("-")) {
    const arg = args[index] as string;
    if (arg === "--") {
      index++;
      break;
    }
    index += XARGS_VALUE_OPTIONS.has(arg) ? 2 : 1;
  }
  return args.slice(index);
}

function checkXargs(command: string, tokens: string[]): PermissionViolation | undefined {
  const inner = xargsInnerTokens(tokens.slice(1));
  if (inner.length === 0 || basename(inner[0] as string) !== "rm") return undefined;
  const parsed = parseRmArguments(inner);
  if (!parsed.recursive || !parsed.force) return undefined;
  return bashViolation(
    command,
    "xargs applies rm -rf to paths read from stdin, so the deletion targets are not visible in the command.",
    "Use find ... -print first and delete only specific files inside /tmp instead, or ask the user to review the list.",
  );
}

function checkFind(command: string, tokens: string[]): PermissionViolation | undefined {
  const expression = tokens.slice(1);
  for (let index = 0; index < expression.length; index++) {
    const arg = expression[index] as string;
    if (arg === "-delete") {
      return bashViolation(command, "find -delete removes every matching path in the searched tree.", "Use find ... -print first and remove only specific paths inside /tmp instead.");
    }
    if (arg === "-exec" || arg === "-execdir" || arg === "-ok" || arg === "-okdir") {
      const execTokens: string[] = [];
      let cursor = index + 1;
      while (cursor < expression.length && expression[cursor] !== ";" && expression[cursor] !== "+") {
        execTokens.push(expression[cursor] as string);
        cursor++;
      }
      if (execTokens[0] && basename(execTokens[0]) === "rm") {
        return bashViolation(command, "find -exec rm deletes every matching path in the searched tree.", "Use find ... -print first and remove only specific paths inside /tmp instead.");
      }
      index = cursor;
    }
  }
  return undefined;
}

function gitSubcommand(args: string[]): { name: string; rest: string[] } | undefined {
  const withValue = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
  let i = 0;
  while (i < args.length && (args[i] as string).startsWith("-")) i += withValue.has(args[i] as string) ? 2 : 1;
  return i >= args.length ? undefined : { name: args[i] as string, rest: args.slice(i + 1) };
}

const hasShortFlag = (args: string[], flag: string): boolean => args.some((arg) => arg.startsWith("-") && !arg.startsWith("--") && arg.slice(1).includes(flag));

function checkGit(command: string, tokens: string[]): PermissionViolation | undefined {
  const git = gitSubcommand(tokens.slice(1));
  if (!git) return undefined;
  if (git.name === "push" && git.rest.some((arg) => arg === "--force" || arg === "-f" || hasShortFlag([arg], "f"))) {
    return bashViolation(command, "force-pushing rewrites remote history and can overwrite others' work.", 'Use "git push" without --force, or push to a new branch and open a pull request.');
  }
  if (git.name === "reset" && git.rest.includes("--hard")) {
    return bashViolation(command, "git reset --hard discards uncommitted changes permanently.", 'Commit the changes first, or use "git reset" without --hard.');
  }
  if (git.name === "clean") {
    const dryRun = git.rest.some((arg) => arg === "-n" || arg === "--dry-run" || hasShortFlag([arg], "n"));
    const force = git.rest.some((arg) => arg === "--force" || hasShortFlag([arg], "f"));
    if (force && !dryRun) {
      return bashViolation(command, "git clean -f deletes untracked files permanently.", 'Preview with "git clean -nd", or use rm only on the specific untracked files instead.');
    }
  }
  return undefined;
}

function checkChmod(command: string, tokens: string[]): PermissionViolation | undefined {
  const recursive = tokens.slice(1).some((arg) => arg === "--recursive" || (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("R")));
  if (!recursive) return undefined;
  return bashViolation(command, "recursive chmod changes permissions across an entire directory tree.", "Use a non-recursive chmod on specific files instead, or narrow the target path first.");
}

const SHELL_WRAPPERS = new Set(["bash", "sh", "zsh", "dash"]);

function evaluateRecursive(command: string, display: string, cwd: string, depth: number): PermissionViolation | undefined {
  if (depth > 8) return undefined;
  for (const segment of splitCommandSegments(command)) {
    const tokens = tokenizeCommandSegment(segment);
    if (tokens.length === 0) continue;
    let start = 0;
    while (start < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[start] as string)) start++;
    const name = basename(tokens[start] ?? "");
    const args = tokens.slice(start);
    let violation: PermissionViolation | undefined;
    if (name === "rm") violation = checkRm(display, args, cwd);
    else if (name === "sudo") violation = bashViolation(display, "sudo can change the system outside the workspace.", "Run the command without sudo or ask the user to run it manually.");
    else if (name === "git") violation = checkGit(display, args);
    else if (name === "dd") violation = bashViolation(display, "dd can overwrite files and raw devices without confirmation.", "Use cp or write only to a specific path you control, and verify the destination first.");
    else if (/^mkfs(\..+)?$/.test(name)) violation = bashViolation(display, "mkfs formats a filesystem and destroys its existing contents.", "Ask the user to format the device manually after confirming the target.");
    else if (name === "chmod") violation = checkChmod(display, args);
    else if (name === "xargs") violation = checkXargs(display, args);
    else if (name === "find") violation = checkFind(display, args);
    else if (SHELL_WRAPPERS.has(name)) {
      const inner = shellWrapperInnerCommand(args);
      if (inner !== undefined) violation = evaluateRecursive(inner, display, cwd, depth + 1);
    } else if (name === "eval") {
      const inner = args.slice(1).join(" ").trim();
      if (inner.length > 0) violation = evaluateRecursive(inner, display, cwd, depth + 1);
    }
    if (violation) return violation;
  }
  return undefined;
}

/** `undefined` when the command may run; otherwise why it was blocked and what to do instead. */
export function evaluateBashCommand(command: string, cwd: string): PermissionViolation | undefined {
  return evaluateRecursive(command, command, cwd, 0);
}

// --- protected paths ---------------------------------------------------------------------------------------------------------

const ENV_TEMPLATE = /^\.env(\..+)?\.(example|sample|template)$/;

/**
 * `edit` and `write` do not touch `.git` (git manages it), `.env*` files (secrets; the `.example`, `.sample` and `.template` ones
 * are fine) or `node_modules` (the package manager manages it). Takes the path inside the workspace; `bash` is not covered here.
 */
export function evaluateProtectedPath(toolName: "edit" | "write", inputPath: string, root: string): PermissionViolation | undefined {
  const absolute = resolve(root, inputPath);
  const inside = relative(root, absolute);
  const components = (inside.startsWith("..") || isAbsolute(inside) ? absolute : inside).split(sep).filter((component) => component.length > 0);
  const blocked = (why: string, alternative: string): PermissionViolation => ({
    kind: "protected-path",
    reason: `Blocked ${toolName} on "${inputPath}": ${why} ${alternative}`,
  });
  if (components.some((component) => component.startsWith(".env") && !ENV_TEMPLATE.test(component))) {
    return blocked(".env files can contain secrets.", "Ask the user to change it, or keep the value in a non-secret config file.");
  }
  if (components.includes(".git")) return blocked("git internals are managed by git itself.", "Use git commands instead of editing files under .git.");
  if (components.includes("node_modules")) return blocked("dependencies are managed by the package manager.", "Update package.json and reinstall the dependencies instead.");
  return undefined;
}
