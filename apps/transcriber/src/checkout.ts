import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** O que o checkout de onde o serviço roda diz sobre o destino de produção. */
export interface Checkout {
  /** O endereço público do gateway, versionado (`scripts/production-gateway.json`), o mesmo do relator do pipeline. */
  productionUrl: string;
  /** Uma worktree ligada: dela nada vai à produção. */
  linkedWorktree: boolean;
}

export function readCheckout(root: string): Checkout {
  const { url } = JSON.parse(readFileSync(join(root, "scripts", "production-gateway.json"), "utf8")) as { url: string };
  // Numa worktree ligada o `.git` é um arquivo; na principal, uma pasta.
  const linkedWorktree = statSync(join(root, ".git"), { throwIfNoEntry: false })?.isFile() ?? false;
  return { productionUrl: url, linkedWorktree };
}
