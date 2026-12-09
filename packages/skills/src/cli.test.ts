import { createHash } from "node:crypto";
import {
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
    const result = await skills("doctor");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Comando desconhecido: doctor");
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
