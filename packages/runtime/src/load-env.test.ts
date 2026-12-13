import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { loadRootEnv, MONOREPO_ROOT } from "./load-env";

const KEYS = ["RUNTIME_TEST_A", "RUNTIME_TEST_B", "RUNTIME_TEST_C"];
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "runtime-env-"));
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of KEYS) delete process.env[key];
});

test(".env.local vence o .env e o ambiente do shell vence os dois", () => {
  writeFileSync(join(dir, ".env"), "RUNTIME_TEST_A=env\nRUNTIME_TEST_B=env\nRUNTIME_TEST_C=env\n");
  writeFileSync(join(dir, ".env.local"), "RUNTIME_TEST_A=local\nRUNTIME_TEST_B=local\n");
  process.env.RUNTIME_TEST_A = "shell";

  loadRootEnv(dir);

  expect(process.env.RUNTIME_TEST_A).toBe("shell");
  expect(process.env.RUNTIME_TEST_B).toBe("local");
  expect(process.env.RUNTIME_TEST_C).toBe("env");
});

test("sem nenhum arquivo, nao muda nada", () => {
  expect(() => loadRootEnv(dir)).not.toThrow();
});

test("a raiz padrao e a do monorepo, a partir de src ou de dist", () => {
  expect(existsSync(join(MONOREPO_ROOT, "pnpm-workspace.yaml"))).toBe(true);
});
