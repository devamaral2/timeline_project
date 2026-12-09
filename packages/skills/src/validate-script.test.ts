import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const VALIDATOR = ".agents/scripts/validate.sh";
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

  it("continua exposto pelo comando que os agentes conhecem", () => {
    const manifest = JSON.parse(text(PACKAGE_JSON)) as {
      scripts: Record<string, string>;
    };

    expect(manifest.scripts["agents:validate"]).toBe(".agents/scripts/validate.sh");
  });
});
