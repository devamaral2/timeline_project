import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { evaluateBashCommand, evaluateProtectedPath } from "./permission-gate";

const cwd = "/workspace";
const blocked = (command: string) => evaluateBashCommand(command, cwd)?.reason;

describe("comandos destrutivos do bash", () => {
  it.each([
    "rm -rf /workspace/dist",
    "rm -fr ./build",
    "rm -r -f src",
    "rm --recursive --force /",
    "sudo apt-get install x",
    "git push --force origin main",
    "git push -f",
    "git -C repo push --force-with-lease -f",
    "git reset --hard HEAD~3",
    "git clean -fd",
    "dd if=/dev/zero of=/dev/sda",
    "mkfs.ext4 /dev/sda1",
    "chmod -R 777 .",
    "find . -name '*.log' -delete",
    "find . -type f -exec rm {} ;",
    "ls | xargs rm -rf",
  ])("barra `%s`", (command) => {
    expect(blocked(command)).toMatch(/^Blocked destructive bash command/);
  });

  it.each(["bash -c 'rm -rf /workspace'", "sh -lc \"cd x && rm -rf y\"", "eval rm -rf ./a", "ls && rm -rf ./a", "echo ok; sudo reboot", "FOO=1 rm -rf ./a"])(
    "barra o que esta dentro de um shell, de um eval ou de uma lista: `%s`",
    (command) => {
      expect(blocked(command)).toBeDefined();
    },
  );

  it.each([
    "ls -la",
    "git status",
    "git push origin feat/x",
    "git reset HEAD file.ts",
    "git clean -nd",
    "rm file.txt",
    "rm -f file.txt",
    "rm -r empty-dir",
    `rm -rf ${tmpdir()}/build-cache`,
    "rm -rf /tmp/x /tmp/y",
    "echo 'rm -rf /'",
    "grep -r 'sudo' src",
    "find . -name '*.ts' -print",
    "chmod +x script.sh",
    "pnpm test && pnpm build",
  ])("deixa passar `%s`", (command) => {
    expect(blocked(command)).toBeUndefined();
  });

  it("o motivo diz o que foi barrado, por que e a alternativa, sem recomendar o stash", () => {
    const reason = blocked("git reset --hard") as string;

    expect(reason).toContain("git reset --hard");
    expect(reason).toContain("discards uncommitted changes");
    expect(reason).not.toMatch(/stash/);
  });

  it("rm -rf com uma variavel nao prova que o alvo esta em /tmp: barra", () => {
    expect(blocked("rm -rf /tmp/$DIR")).toBeDefined();
  });
});

describe("caminhos protegidos do edit e do write", () => {
  const root = "/workspace";
  const check = (path: string) => evaluateProtectedPath("edit", path, root);

  it.each([".git/config", "repo/.git/hooks/pre-commit", ".env", "app/.env.local", "node_modules/x/index.js"])("protege %s", (path) => {
    expect(check(path)?.reason).toMatch(/^Blocked edit on/);
  });

  it.each(["src/a.ts", ".env.example", "config/.env.sample", ".github/workflows/ci.yml", "docs/env.md", ".gitignore", ".gitattributes"])("deixa editar %s", (path) => {
    expect(check(path)).toBeUndefined();
  });
});
