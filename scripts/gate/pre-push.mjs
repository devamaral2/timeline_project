// Hook `pre-push`: so deixa sair o commit cujo conteudo passou na bateria inteira (`pnpm gate`). O git chama com uma linha
// por ref na entrada padrao: `<ref local> <sha local> <ref remota> <sha remoto>`.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { commitTree, receiptFor } from "./receipts.mjs";

const GATE = "scripts/gate/gate.mjs";

/** Os commits a conferir: so branches; apagar uma branch remota (sha local zerado) e empurrar tag nao entregam codigo. */
export function pushedCommits(input) {
  return input
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, local, remote]) => remote?.startsWith("refs/heads/") && !/^0+$/.test(local))
    .map(([, local, remote]) => ({ commit: local, branch: remote.slice("refs/heads/".length) }));
}

function hasGate(root, commit) {
  try {
    execFileSync("git", ["-C", root, "cat-file", "-e", `${commit}:${GATE}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Os commits sem comprovante. Uma branch anterior a bateria nao tem como rodar `pnpm gate`, entao passa. */
export const withoutReceipt = (root, commits) =>
  commits.filter(({ commit }) => hasGate(root, commit) && !receiptFor(root, commitTree(root, commit)).complete());

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const root = process.cwd();
  const missing = withoutReceipt(root, pushedCommits(readFileSync(0, "utf8")));
  for (const { commit, branch } of missing) console.error(`Push recusado: ${branch} (${commit.slice(0, 12)}) nao passou na bateria.`);
  if (missing.length) {
    console.error("Rode `pnpm gate` com tudo commitado e a pasta limpa, espere passar e repita o push. Vale para qualquer mudanca, por menor que seja.");
    process.exitCode = 1;
  }
}
