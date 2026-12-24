import { execFileSync } from "node:child_process";
import { describe, expect, test as it } from "vitest";

describe("generated desktop tokens", () => {
  it("keeps versioned braidtokens.h synchronized with packages/theme", () => {
    const repositoryRoot = process.cwd();
    expect(() => execFileSync("pnpm", ["exec", "tsx", "scripts/theme/generate-desktop-tokens.ts", "--check"], {
      cwd: repositoryRoot,
      stdio: "pipe",
    })).not.toThrow();
  });
});
