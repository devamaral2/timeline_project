import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "./cli";

let repo: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "skills-cli-"));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

type Result = { code: number; stdout: string; stderr: string };

async function skills(...argv: string[]): Promise<Result> {
  const output: Result = { code: 0, stdout: "", stderr: "" };
  output.code = await runCli(argv, {
    cwd: repo,
    stdout: (text) => {
      output.stdout += text;
    },
    stderr: (text) => {
      output.stderr += text;
    },
  });
  return output;
}

function definition(name: string, description = `Descrição de ${name}.`): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

function writeSkill(
  name: string,
  options: { skillMarkdown?: string; metadata?: boolean } = {},
): void {
  const directory = join(repo, ".agents", "skills", name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "SKILL.md"),
    options.skillMarkdown ?? definition(name),
  );
  if (options.metadata !== false) {
    mkdirSync(join(directory, "agents"), { recursive: true });
    writeFileSync(
      join(directory, "agents", "openai.yaml"),
      `interface:\n  display_name: "${name}"\n  short_description: "Skill ${name} do repositório"\n  default_prompt: "Use $${name} para a tarefa"\n`,
    );
  }
}

function sha256(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

/** Nome e conteúdo de cada arquivo do diretório, para provar que nada mudou. */
function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of readdirSync(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    files[relative(directory, path)] = readFileSync(path, "utf8");
  }
  return files;
}

describe("skills list", () => {
  it("lists a canonical skill with its name, origin and content hash", async () => {
    const skillMarkdown = definition("abrir-app", "Abre a app da worktree já logada.");
    writeSkill("abrir-app", { skillMarkdown });

    const result = await skills("list");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("abrir-app");
    expect(result.stdout).toContain(sha256(skillMarkdown));
    expect(result.stdout).toContain(".agents/skills/abrir-app/SKILL.md");
  });

  it("prints the whole inventory as JSON, ordered by name", async () => {
    const beta = definition("beta");
    const alfa = definition("alfa");
    writeSkill("beta", { skillMarkdown: beta });
    writeSkill("alfa", { skillMarkdown: alfa });

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      version: 1,
      skills: [
        {
          name: "alfa",
          origin: ".agents/skills/alfa/SKILL.md",
          hash: sha256(alfa),
          valid: true,
          problems: [],
        },
        {
          name: "beta",
          origin: ".agents/skills/beta/SKILL.md",
          hash: sha256(beta),
          valid: true,
          problems: [],
        },
      ],
    });
  });

  it("reports a skill without agents/openai.yaml instead of dropping it", async () => {
    writeSkill("sem-metadados", { metadata: false });

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills).toEqual([
      {
        name: "sem-metadados",
        origin: ".agents/skills/sem-metadados/SKILL.md",
        hash: sha256(definition("sem-metadados")),
        valid: false,
        problems: ["metadata-missing"],
      },
    ]);
  });

  it("flags a skill whose frontmatter name diverges from its directory", async () => {
    writeSkill("abraao", { skillMarkdown: definition("abrir-app") });

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills[0]).toMatchObject({
      valid: false,
      problems: ["name-mismatch"],
    });
  });

  it("flags a SKILL.md without frontmatter", async () => {
    writeSkill("sem-frontmatter", { skillMarkdown: "# Só markdown, sem frontmatter\n" });

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills[0]).toMatchObject({
      valid: false,
      problems: ["frontmatter-missing"],
    });
  });

  it("flags a frontmatter that never closes or misses required keys", async () => {
    writeSkill("aberta", { skillMarkdown: "---\nname: aberta\ndescription: Sem fim\n" });
    writeSkill("sem-descricao", { skillMarkdown: "---\nname: sem-descricao\n---\n" });

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills).toMatchObject([
      { name: "aberta", valid: false, problems: ["frontmatter-malformed"] },
      { name: "sem-descricao", valid: false, problems: ["frontmatter-malformed"] },
    ]);
  });

  it("lists a skill directory without SKILL.md as invalid, without a hash", async () => {
    writeSkill("orfa");
    rmSync(join(repo, ".agents/skills/orfa/SKILL.md"));

    const result = await skills("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills).toEqual([
      {
        name: "orfa",
        origin: ".agents/skills/orfa/SKILL.md",
        hash: null,
        valid: false,
        problems: ["skill-md-missing"],
      },
    ]);
  });

  it("shows every reason of a broken skill in the human output", async () => {
    writeSkill("quebrada", {
      skillMarkdown: "---\nname: outra\ndescription: Descrição\n---\n",
      metadata: false,
    });

    const result = await skills("list");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("quebrada");
    expect(result.stdout).toContain("invalida (name-mismatch, metadata-missing)");
    expect(result.stdout).toContain(".agents/skills/quebrada/SKILL.md");
  });
});

describe("skills list: argumentos e erros de leitura", () => {
  it("rejects an unknown flag without printing the inventory", async () => {
    writeSkill("alfa");

    const result = await skills("list", "--nada");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Argumento desconhecido: --nada");
    expect(result.stderr).toContain("Uso:");
  });

  it("rejects an unknown command", async () => {
    const result = await skills("publicar");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Comando desconhecido: publicar");
  });

  it("asks for a command when called with no arguments", async () => {
    const result = await skills();

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Uso:");
  });

  it("fails with a readable message when .agents/skills does not exist", async () => {
    const result = await skills("list");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Não encontrei .agents/skills");
    expect(result.stderr).toContain(repo);
  });

  it("lists an empty inventory without failing", async () => {
    mkdirSync(join(repo, ".agents/skills"), { recursive: true });

    const human = await skills("list");
    const json = await skills("list", "--json");

    expect(human.code).toBe(0);
    expect(human.stdout).toBe("Nenhuma skill em .agents/skills\n");
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ version: 1, skills: [] });
  });

  it("never writes to the checked out repository", async () => {
    writeSkill("alfa");
    writeSkill("quebrada", { skillMarkdown: "# sem frontmatter\n", metadata: false });
    const before = snapshot(repo);

    await skills("list");
    await skills("list", "--json");

    expect(snapshot(repo)).toEqual(before);
  });
});

describe("skills disable e enable: contrato de distribuição", () => {
  function distribution(): string {
    return readFileSync(join(repo, ".agents", "skills.distribution.json"), "utf8");
  }

  it("creates the contract with the documented defaults when it does not exist", async () => {
    writeSkill("abrir-app");

    const result = await skills("disable", "abrir-app", "--provider", "claude");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("abrir-app");
    expect(JSON.parse(distribution())).toMatchObject({
      version: 1,
      defaults: { claude: true, codex: true, pi: true },
      assignments: { "abrir-app": { claude: false } },
    });
  });

  it("gives the skill back to the provider default when enable undoes the exception", async () => {
    writeSkill("abrir-app");
    await skills("disable", "abrir-app", "--provider", "pi");

    const result = await skills("enable", "abrir-app", "--provider", "pi");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("ligada em pi (padrão)");
    expect(JSON.parse(distribution())).toMatchObject({ assignments: {} });
  });

  it("does not duplicate the entry when the same command runs twice", async () => {
    writeSkill("alfa");

    await skills("disable", "alfa", "--provider", "pi");
    const afterFirst = distribution();
    const second = await skills("disable", "alfa", "--provider", "pi");

    expect(second.code).toBe(0);
    expect(second.stderr).toBe("");
    expect(distribution()).toBe(afterFirst);
    expect(JSON.parse(distribution()).assignments).toEqual({ alfa: { pi: false } });
  });

  it("refuses codex, which carries every canonical skill without a distribution", async () => {
    writeSkill("alfa");

    const disabled = await skills("disable", "alfa", "--provider", "codex");
    const enabled = await skills("enable", "alfa", "--provider", "codex", "--json");

    for (const result of [disabled, enabled]) {
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("codex carrega todas as skills canônicas");
      expect(result.stderr).toContain("não há distribuição a declarar");
      expect(result.stderr).toContain("claude, pi");
    }
    expect(existsSync(join(repo, ".agents", "skills.distribution.json"))).toBe(false);
  });

  it("keeps the other entries and the formatting of a hand written contract", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    const handWritten = {
      version: 1,
      note: "contrato revisado à mão",
      defaults: { claude: true, codex: true, omp: false, pi: true },
      assignments: { alfa: { pi: false }, zeta: { claude: false } },
    };
    writeFileSync(join(repo, ".agents", "skills.distribution.json"), `${JSON.stringify(handWritten, null, 4)}\n`);

    const result = await skills("disable", "beta", "--provider", "claude");

    expect(result.code).toBe(0);
    const text = distribution();
    const contract = JSON.parse(text);
    expect(contract).toMatchObject({
      version: 1,
      note: "contrato revisado à mão",
      defaults: { claude: true, codex: true, omp: false, pi: true },
      assignments: {
        alfa: { pi: false },
        beta: { claude: false },
        zeta: { claude: false },
      },
    });
    expect(Object.keys(contract)).toEqual(["version", "$comment", "defaults", "assignments", "note"]);
    expect(Object.keys(contract.defaults)).toEqual(["claude", "codex", "omp", "pi"]);
    expect(Object.keys(contract.assignments)).toEqual(["alfa", "beta", "zeta"]);
    expect(text.startsWith(`{\n  "version": 1,\n`)).toBe(true);
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("records an exception only when it differs from the provider default", async () => {
    writeSkill("alfa");
    writeFileSync(
      join(repo, ".agents", "skills.distribution.json"),
      `${JSON.stringify({ version: 1, defaults: { claude: false, codex: true, pi: true }, assignments: {} }, null, 2)}\n`,
    );
    const before = distribution();

    const redundant = await skills("disable", "alfa", "--provider", "claude");
    expect(redundant.code).toBe(0);
    expect(distribution()).toBe(before);

    const exception = await skills("enable", "alfa", "--provider", "claude");
    expect(exception.code).toBe(0);
    expect(JSON.parse(distribution()).assignments).toEqual({ alfa: { claude: true } });
  });

  it("refuses a skill that does not exist and writes nothing", async () => {
    writeSkill("alfa");

    const result = await skills("disable", "nao-existe", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Skill desconhecida: nao-existe");
    expect(existsSync(join(repo, ".agents", "skills.distribution.json"))).toBe(false);
  });

  it("refuses an unknown provider and names the known ones", async () => {
    writeSkill("alfa");

    const result = await skills("enable", "alfa", "--provider", "omp");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Provider desconhecido: omp");
    expect(result.stderr).toContain("claude, codex, pi");
    expect(existsSync(join(repo, ".agents", "skills.distribution.json"))).toBe(false);
  });
});

describe("skills enable e disable: argumentos e contrato inválido", () => {
  function distributionPath(): string {
    return join(repo, ".agents", "skills.distribution.json");
  }

  it("asks for the skill, the provider and rejects what it does not know", async () => {
    writeSkill("alfa");
    writeSkill("beta");

    const withoutSkill = await skills("disable", "--provider", "pi");
    const withoutProvider = await skills("disable", "alfa");
    const withoutProviderValue = await skills("disable", "alfa", "--provider");
    const extraArgument = await skills("disable", "alfa", "beta", "--provider", "pi");
    const unknownFlag = await skills("enable", "alfa", "--provider", "pi", "--nada");

    expect(withoutSkill.code).toBe(1);
    expect(withoutSkill.stderr).toContain("Falta a skill");
    expect(withoutSkill.stderr).toContain("Uso:");
    expect(withoutProvider.code).toBe(1);
    expect(withoutProvider.stderr).toContain("Falta --provider");
    expect(withoutProvider.stderr).toContain("claude, codex, pi");
    expect(withoutProviderValue.code).toBe(1);
    expect(withoutProviderValue.stderr).toContain("Falta --provider");
    expect(extraArgument.code).toBe(1);
    expect(extraArgument.stderr).toContain("Argumento desconhecido: beta");
    expect(unknownFlag.code).toBe(1);
    expect(unknownFlag.stderr).toContain("Argumento desconhecido: --nada");
    expect(existsSync(distributionPath())).toBe(false);
  });

  it("fails with a readable message when the contract is not valid JSON, without rewriting it", async () => {
    writeSkill("alfa");
    mkdirSync(join(repo, ".agents"), { recursive: true });
    writeFileSync(distributionPath(), '{"version": 1,');

    const result = await skills("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("não é JSON válido");
    expect(readFileSync(distributionPath(), "utf8")).toBe('{"version": 1,');
  });

  it("fails when the contract speaks another version, without rewriting it", async () => {
    writeSkill("alfa");
    mkdirSync(join(repo, ".agents"), { recursive: true });
    const otherVersion = `${JSON.stringify({ version: 2, defaults: {}, assignments: {} }, null, 2)}\n`;
    writeFileSync(distributionPath(), otherVersion);

    const result = await skills("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("versão 2");
    expect(result.stderr).toContain("versão 1");
    expect(readFileSync(distributionPath(), "utf8")).toBe(otherVersion);
  });

  it("refuses to run outside the repository root", async () => {
    const result = await skills("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Não encontrei .agents/skills");
  });

  it("reports the decision as JSON when asked", async () => {
    writeSkill("alfa");

    const result = await skills("disable", "alfa", "--provider", "pi", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      version: 1,
      file: ".agents/skills.distribution.json",
      skill: "alfa",
      provider: "pi",
      enabled: false,
      source: "exceção",
      changed: true,
    });
  });
});
