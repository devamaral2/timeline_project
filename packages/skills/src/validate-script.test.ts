import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const VALIDATOR = ".agents/scripts/validate.sh";
const GIT_RULE = ".agents/scripts/check-claude-skills.sh";
const PACKAGE_JSON = "package.json";

/**
 * Sobe de `process.cwd()` até achar o validador do repositório. O vitest roda da raiz do
 * monorepo; o projeto `skills` só muda o diretório dos testes, não a pasta de trabalho.
 */
function repositoryRoot(start = process.cwd()): string {
  let directory = resolve(start);
  for (;;) {
    if (existsSync(join(directory, VALIDATOR))) {
      return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error(`não achei ${VALIDATOR} a partir de ${start}`);
    }
    directory = parent;
  }
}

function text(path: string): string {
  return readFileSync(join(repositoryRoot(), path), "utf8");
}

/**
 * O validador do repositório (`pnpm agents:validate`) é o comando que os agentes já
 * conhecem. As regras de skill vivem no motor, e o validador só delega: estes testes
 * guardam a fronteira, para uma regra nova não voltar a ser escrita duas vezes (uma no
 * motor e outra no bash).
 */
describe("validador do repositório", () => {
  it("delega as regras de skill ao motor, com o doctor em modo de checagem", () => {
    expect(text(VALIDATOR)).toContain("skills doctor --check");
  });

  it("não repete nenhuma regra de skill: contrato, metadado e artefatos são do motor", () => {
    const script = text(VALIDATOR);

    for (const rule of ["SKILL.md", "openai.yaml", "frontmatter", "short_description", "skills_root"]) {
      expect(script).not.toContain(rule);
    }
  });

  it("delega a regra de Git de .claude/skills ao script que é testado de verdade", () => {
    expect(text(VALIDATOR)).toContain("bash .agents/scripts/check-claude-skills.sh");
    expect(text(VALIDATOR)).not.toContain('[[ -d .claude/skills ]]');
  });

  it("mantém .pi/settings.json fora do Git, como .claude/skills: os dois são artefatos", () => {
    const ignored = spawnSync("git", ["check-ignore", "-q", ".pi/settings.json"], {
      cwd: repositoryRoot(),
      encoding: "utf8",
    });

    expect(ignored.status).toBe(0);
    expect(text(".gitignore")).toContain(".pi/settings.json");
  });

  it("continua exposto pelo comando que os agentes conhecem", () => {
    const manifest = JSON.parse(text(PACKAGE_JSON)) as {
      scripts: Record<string, string>;
    };

    expect(manifest.scripts["agents:validate"]).toBe(".agents/scripts/validate.sh");
  });
});

const sandboxes: string[] = [];

afterEach(() => {
  for (const root of sandboxes.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * Um repositório git de mentira com o script copiado do repositório e o mesmo `.gitignore`:
 * é assim que a regra do Git de `.claude/skills` (artefato gerado, nunca versionado) roda
 * de verdade — diretório, arquivo ou link simbólico.
 */
function sandbox(): string {
  const root = mkdtempSync(join(tmpdir(), "check-claude-skills-"));
  sandboxes.push(root);
  mkdirSync(join(root, ".agents", "scripts"), { recursive: true });
  copyFileSync(join(repositoryRoot(), GIT_RULE), join(root, GIT_RULE));
  writeFileSync(join(root, ".gitignore"), ".claude/skills/\n");
  git(root, "init", "-q");
  return root;
}

function git(root: string, ...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

function check(root: string): { code: number | null; stderr: string } {
  const result = spawnSync("bash", [GIT_RULE], { cwd: root, encoding: "utf8" });
  return { code: result.status, stderr: result.stderr };
}

describe("regra de Git de .claude/skills", () => {
  it("passa quando o caminho não existe", () => {
    const root = sandbox();

    expect(check(root)).toEqual({ code: 0, stderr: "" });
  });

  it("passa quando o caminho é o diretório gerado e ignorado pelo Git", () => {
    const root = sandbox();
    mkdirSync(join(root, ".claude", "skills"), { recursive: true });
    symlinkSync("../../.agents/skills/alfa", join(root, ".claude", "skills", "alfa"), "dir");

    expect(check(root)).toEqual({ code: 0, stderr: "" });
  });

  it("recusa o diretório quando algum arquivo dele está versionado", () => {
    const root = sandbox();
    mkdirSync(join(root, ".claude", "skills"), { recursive: true });
    writeFileSync(join(root, ".claude", "skills", ".skills-sync.json"), "{}\n");
    git(root, "add", "-f", ".claude/skills/.skills-sync.json");

    const result = check(root);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("não versione esse caminho");
  });

  it("recusa um arquivo no lugar do diretório, versionado ou não", () => {
    const root = sandbox();
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "skills"), "não é diretório\n");

    const loose = check(root);
    git(root, "add", "-f", ".claude/skills");
    const tracked = check(root);

    expect(loose.code).toBe(1);
    expect(loose.stderr).toContain("precisa continuar ignorado pelo Git");
    expect(tracked.code).toBe(1);
    expect(tracked.stderr).toContain("não versione esse caminho");
  });

  it("recusa um link simbólico no lugar do diretório, versionado ou não", () => {
    const root = sandbox();
    mkdirSync(join(root, ".claude"), { recursive: true });
    symlinkSync(join("..", "alvo"), join(root, ".claude", "skills"));

    const loose = check(root);
    git(root, "add", "-f", ".claude/skills");
    const tracked = check(root);

    expect(loose.code).toBe(1);
    expect(loose.stderr).toContain("precisa continuar ignorado pelo Git");
    expect(tracked.code).toBe(1);
    expect(tracked.stderr).toContain("não versione esse caminho");
  });
});
