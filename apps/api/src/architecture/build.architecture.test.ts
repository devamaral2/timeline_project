import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";

const apiRoot = resolve(__dirname, "../..");

/**
 * O build de producao da API e so o `tsc`; nenhum CLI de framework participa.
 */
test("o build nao usa Nest CLI", () => {
  const packageJson = JSON.parse(readFileSync(join(apiRoot, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts.build).not.toContain("nest");
  expect(packageJson.scripts.dev).not.toContain("nest");
  expect(existsSync(join(apiRoot, "nest-cli.json"))).toBe(false);
  expect(readFileSync(join(apiRoot, "tsconfig.json"), "utf8")).not.toMatch(/Decorator/);
});
