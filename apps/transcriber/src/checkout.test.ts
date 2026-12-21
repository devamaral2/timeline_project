import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCheckout } from "./checkout";

describe("o checkout de onde o serviço roda", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function repository(git: "folder" | "file"): string {
    root = mkdtempSync(join(tmpdir(), "braid-checkout-"));
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, "scripts", "production-gateway.json"), JSON.stringify({ url: "https://gateway.exemplo.com" }));
    if (git === "folder") mkdirSync(join(root, ".git"));
    else writeFileSync(join(root, ".git"), "gitdir: /algum/lugar\n");
    return root;
  }

  it("lê o endereço versionado, e a principal não é uma worktree", () => {
    expect(readCheckout(repository("folder"))).toEqual({ productionUrl: "https://gateway.exemplo.com", linkedWorktree: false });
  });

  it("reconhece a worktree ligada pelo `.git` em arquivo", () => {
    expect(readCheckout(repository("file")).linkedWorktree).toBe(true);
  });

  it("o endereço versionado deste repositório é https", () => {
    expect(readCheckout(join(__dirname, "..", "..", "..")).productionUrl).toMatch(/^https:\/\//);
  });
});
