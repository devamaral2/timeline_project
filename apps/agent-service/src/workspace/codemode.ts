import type { CodemodeCall } from "../codemode/capability";
import { evaluateBashCommand, evaluateProtectedPath } from "./permission-gate";
import type { WorkspacePaths } from "./paths";

/** Where the codemode `$keep` helper writes, relative to the workspace root: one folder per `codemode` call. */
export const KEEP_FOLDER = ".codemode";

/**
 * The same gate the direct tool calls pass, for the calls made from inside a codemode script: a script that calls `bash` must not
 * get around the destructive-command refusal (nor `edit`/`write` around the protected paths). The tools enforce the rules too; this
 * is the codemode's own hook, so the refusal shows up as a blocked call in the provenance manifest.
 */
export function createWorkspaceGuard(paths: WorkspacePaths): (call: CodemodeCall) => string | undefined {
  return ({ toolName, args }) => {
    if (toolName === "bash" && typeof args.command === "string") return evaluateBashCommand(args.command, paths.cwd)?.reason;
    if ((toolName === "edit" || toolName === "write") && typeof args.path === "string") return evaluateProtectedPath(toolName, args.path, paths.root)?.reason;
    return undefined;
  };
}

/** `<root>/.codemode/<toolCallId>`: inside the workspace, so `tools.write` accepts it. The id is the run's, so a resumed run repeats the path. */
export function createKeepDir(paths: WorkspacePaths): (toolCallId: string) => string {
  return (toolCallId) => `${paths.root.replace(/\/+$/, "")}/${KEEP_FOLDER}/${toolCallId.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "call"}`;
}
