import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadVaultKeyring, openSecret } from "./open";
import { loadVaultPublicKey, sealSecret } from "./seal";

const repository = resolve(__dirname, "../../..");

/** O comando como o `pnpm vault:keygen` o roda, na raiz do repositorio, com um HOME de teste. */
function keygen(home: string, ...args: string[]) {
  const result = spawnSync(join(repository, "node_modules/.bin/tsx"), ["packages/vault/src/keygen-cli.ts", ...args], {
    cwd: repository,
    env: { PATH: process.env.PATH, HOME: home },
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}`, stdout: result.stdout };
}

const publicKeyIn = (stdout: string): string => /^VAULT_PUBLIC_KEY=(\S+)$/m.exec(stdout)?.[1] ?? "";

describe("pnpm vault:keygen", () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "vault-keygen-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test("grava a privada num arquivo so do dono, mostra a publica e nunca a privada", () => {
    const run = keygen(home);
    const file = join(home, ".braid", "vault", "vault-private-v1.key");

    expect(run.status).toBe(0);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, ".braid", "vault")).mode & 0o777).toBe(0o700);

    const privateKey = readFileSync(file, "utf8").trim();
    expect(run.output).not.toContain(privateKey.slice("v1:".length));
    expect(run.output).toContain(file);

    // As duas metades sao um par.
    const binding = { userId: "ana", name: "openai" };
    const sealed = sealSecret(loadVaultPublicKey(publicKeyIn(run.stdout)), binding, "ida-e-volta");
    expect(openSecret(loadVaultKeyring(privateKey), binding, sealed)).toBe("ida-e-volta");
  });

  test("nao sobrescreve um arquivo que ja existe nem mostra outra chave publica", () => {
    const out = join(home, "par.key");
    keygen(home, "--out", out);
    const before = readFileSync(out, "utf8");

    const again = keygen(home, "--out", out);

    expect(again.status).toBe(1);
    expect(readFileSync(out, "utf8")).toBe(before);
    expect(again.output).not.toContain("VAULT_PUBLIC_KEY=");
    expect(again.output).not.toContain(before.trim().slice("v1:".length));
  });

  test("nao segue um link simbolico no lugar do arquivo", () => {
    const target = join(home, "alvo");
    const out = join(home, "par.key");
    symlinkSync(target, out);

    expect(keygen(home, "--out", out).status).toBe(1);
    expect(existsSync(target)).toBe(false);
  });

  test("--version da o numero do par, no arquivo e na chave publica", () => {
    const run = keygen(home, "--", "--version", "2");
    const file = join(home, ".braid", "vault", "vault-private-v2.key");

    expect(publicKeyIn(run.stdout)).toMatch(/^v2:/);
    expect(readFileSync(file, "utf8")).toMatch(/^v2:/);
  });

  test.each(["0", "-1", "1.5", "dois"])("--version %s e recusada sem gravar nada", (version) => {
    const run = keygen(home, `--version=${version}`);

    expect(run.status).toBe(1);
    expect(existsSync(join(home, ".braid"))).toBe(false);
  });

  test.each(["vault-private.key", "packages/vault/vault-private.key", "pasta-nova/vault-private.key"])(
    "nao grava dentro do repositorio (%s)",
    (path) => {
      const run = keygen(home, "--out", path);

      expect(run.status).toBe(1);
      expect(existsSync(join(repository, path))).toBe(false);
      expect(existsSync(join(repository, "pasta-nova"))).toBe(false);
    },
  );

  test("nao grava dentro de outro checkout do git, mesmo por um link para uma pasta dele", () => {
    const checkout = join(home, "checkout");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    mkdirSync(join(checkout, "sub"));
    const shortcut = join(home, "atalho");
    symlinkSync(join(checkout, "sub"), shortcut);

    expect(keygen(home, "--out", join(shortcut, "par.key")).status).toBe(1);
    expect(existsSync(join(checkout, "sub", "par.key"))).toBe(false);
  });
});
