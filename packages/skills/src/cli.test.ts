import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSandbox, definition, type Sandbox } from "./testing/sandbox";

let sandbox: Sandbox;

beforeEach(() => {
  sandbox = createSandbox("cli");
});

afterEach(() => {
  sandbox.remove();
});

function sha256(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

describe("skills list", () => {
  it("lists a canonical skill with its name, origin and content hash", async () => {
    const skillMarkdown = definition("abrir-app", "Abre a app da worktree já logada.");
    sandbox.writeSkill("abrir-app", { skillMarkdown });

    const result = await sandbox.cli("list");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("abrir-app");
    expect(result.stdout).toContain(sha256(skillMarkdown));
    expect(result.stdout).toContain(".agents/skills/abrir-app/SKILL.md");
  });

  it("prints the whole inventory as JSON, ordered by name", async () => {
    const beta = definition("beta");
    const alfa = definition("alfa");
    sandbox.writeSkill("beta", { skillMarkdown: beta });
    sandbox.writeSkill("alfa", { skillMarkdown: alfa });

    const result = await sandbox.cli("list", "--json");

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
    sandbox.writeSkill("sem-metadados", { metadata: false });

    const result = await sandbox.cli("list", "--json");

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
    sandbox.writeSkill("abraao", { skillMarkdown: definition("abrir-app") });

    const result = await sandbox.cli("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills[0]).toMatchObject({
      valid: false,
      problems: ["name-mismatch"],
    });
  });

  it("flags a SKILL.md without frontmatter", async () => {
    sandbox.writeSkill("sem-frontmatter", { skillMarkdown: "# Só markdown, sem frontmatter\n" });

    const result = await sandbox.cli("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills[0]).toMatchObject({
      valid: false,
      problems: ["frontmatter-missing"],
    });
  });

  it("flags a frontmatter that never closes or misses required keys", async () => {
    sandbox.writeSkill("aberta", { skillMarkdown: "---\nname: aberta\ndescription: Sem fim\n" });
    sandbox.writeSkill("sem-descricao", { skillMarkdown: "---\nname: sem-descricao\n---\n" });

    const result = await sandbox.cli("list", "--json");

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).skills).toMatchObject([
      { name: "aberta", valid: false, problems: ["frontmatter-malformed"] },
      { name: "sem-descricao", valid: false, problems: ["frontmatter-malformed"] },
    ]);
  });

  it("lists a skill directory without SKILL.md as invalid, without a hash", async () => {
    sandbox.writeSkill("orfa");
    rmSync(join(sandbox.root, ".agents/skills/orfa/SKILL.md"));

    const result = await sandbox.cli("list", "--json");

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
    sandbox.writeSkill("quebrada", {
      skillMarkdown: "---\nname: outra\ndescription: Descrição\n---\n",
      metadata: false,
    });

    const result = await sandbox.cli("list");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("quebrada");
    expect(result.stdout).toContain("invalida (name-mismatch, metadata-missing)");
    expect(result.stdout).toContain(".agents/skills/quebrada/SKILL.md");
  });
});

describe("skills list: argumentos e erros de leitura", () => {
  it("rejects an unknown flag without printing the inventory", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("list", "--nada");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Argumento desconhecido: --nada");
    expect(result.stderr).toContain("Uso:");
  });

  it("rejects an unknown command", async () => {
    const result = await sandbox.cli("publicar");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Comando desconhecido: publicar");
  });

  it("asks for a command when called with no arguments", async () => {
    const result = await sandbox.cli();

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Uso:");
  });

  it("fails with a readable message when .agents/skills does not exist", async () => {
    const result = await sandbox.cli("list");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Não encontrei .agents/skills");
    expect(result.stderr).toContain(sandbox.root);
  });

  it("lists an empty inventory without failing", async () => {
    mkdirSync(join(sandbox.root, ".agents/skills"), { recursive: true });

    const human = await sandbox.cli("list");
    const json = await sandbox.cli("list", "--json");

    expect(human.code).toBe(0);
    expect(human.stdout).toBe("Nenhuma skill em .agents/skills\n");
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ version: 1, skills: [] });
  });

  it("never writes to the checked out repository", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("quebrada", { skillMarkdown: "# sem frontmatter\n", metadata: false });
    const before = sandbox.snapshot();

    await sandbox.cli("list");
    await sandbox.cli("list", "--json");

    expect(sandbox.snapshot()).toEqual(before);
  });
});

describe("skills disable e enable: contrato de distribuição", () => {
  function distribution(): string {
    return readFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), "utf8");
  }

  it("creates the contract with the documented defaults when it does not exist", async () => {
    sandbox.writeSkill("abrir-app");

    const result = await sandbox.cli("disable", "abrir-app", "--provider", "claude");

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
    sandbox.writeSkill("abrir-app");
    await sandbox.cli("disable", "abrir-app", "--provider", "pi");

    const result = await sandbox.cli("enable", "abrir-app", "--provider", "pi");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("ligada em pi (padrão)");
    expect(JSON.parse(distribution())).toMatchObject({ assignments: {} });
  });

  it("does not duplicate the entry when the same command runs twice", async () => {
    sandbox.writeSkill("alfa");

    await sandbox.cli("disable", "alfa", "--provider", "pi");
    const afterFirst = distribution();
    const second = await sandbox.cli("disable", "alfa", "--provider", "pi");

    expect(second.code).toBe(0);
    expect(second.stderr).toBe("");
    expect(distribution()).toBe(afterFirst);
    expect(JSON.parse(distribution()).assignments).toEqual({ alfa: { pi: false } });
  });

  it("refuses codex, which carries every canonical skill without a distribution", async () => {
    sandbox.writeSkill("alfa");

    const disabled = await sandbox.cli("disable", "alfa", "--provider", "codex");
    const enabled = await sandbox.cli("enable", "alfa", "--provider", "codex", "--json");

    for (const result of [disabled, enabled]) {
      expect(result.code).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("codex carrega todas as skills canônicas");
      expect(result.stderr).toContain("não há distribuição a declarar");
      expect(result.stderr).toContain("claude, pi");
    }
    expect(existsSync(join(sandbox.root, ".agents", "skills.distribution.json"))).toBe(false);
  });

  it("preserves the formatting and the extra keys of a hand written contract", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");
    const handWritten = [
      "{",
      '    "version": 1,',
      '    "note": "contrato revisado à mão",',
      '    "defaults": {',
      '        "claude": true,',
      '        "codex": true,',
      '        "omp": false,',
      '        "pi": true',
      "    },",
      '    "assignments": {',
      '        "alfa": {',
      '            "pi": false',
      "        },",
      '        "zeta": {',
      '            "claude": false',
      "        }",
      "    }",
      "}",
      "",
    ].join("\n");
    writeFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), handWritten);

    const result = await sandbox.cli("disable", "beta", "--provider", "claude");

    expect(result.code).toBe(0);
    const text = distribution();
    expect(JSON.parse(text)).toMatchObject({
      version: 1,
      note: "contrato revisado à mão",
      defaults: { claude: true, codex: true, omp: false, pi: true },
      assignments: {
        alfa: { pi: false },
        beta: { claude: false },
        zeta: { claude: false },
      },
    });
    // O arquivo inteiro não é reformatado: a indentação de 4 espaços, a ordem das chaves
    // e a chave extra do topo ficam como estavam; só `defaults` e `assignments` mudam.
    expect(Object.keys(JSON.parse(text))).toEqual(["version", "note", "defaults", "assignments"]);
    expect(text.startsWith('{\n    "version": 1,\n    "note": "contrato revisado à mão",\n')).toBe(true);
    expect(text).toContain('    "defaults": {\n        "claude": true,\n        "codex": true,');
    expect(text).toContain(
      '    "assignments": {\n        "alfa": {\n            "pi": false\n        },\n        "beta": {\n            "claude": false\n        },\n        "zeta": {\n            "claude": false\n        }\n    }\n}\n',
    );
  });

  it("does not touch the file again when the decision is already there", async () => {
    sandbox.writeSkill("alfa");
    const handWritten = '{"version":1,"assignments":{"alfa":{"pi":false}}}\n';
    writeFileSync(join(sandbox.root, ".agents", "skills.distribution.json"), handWritten);

    const result = await sandbox.cli("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(0);
    expect(distribution()).toBe(handWritten);
  });

  it("records an exception only when it differs from the provider default", async () => {
    sandbox.writeSkill("alfa");
    writeFileSync(
      join(sandbox.root, ".agents", "skills.distribution.json"),
      `${JSON.stringify({ version: 1, defaults: { claude: false, codex: true, pi: true }, assignments: {} }, null, 2)}\n`,
    );
    const before = distribution();

    const redundant = await sandbox.cli("disable", "alfa", "--provider", "claude");
    expect(redundant.code).toBe(0);
    expect(distribution()).toBe(before);

    const exception = await sandbox.cli("enable", "alfa", "--provider", "claude");
    expect(exception.code).toBe(0);
    expect(JSON.parse(distribution()).assignments).toEqual({ alfa: { claude: true } });
  });

  it("refuses a skill that does not exist and writes nothing", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("disable", "nao-existe", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Skill desconhecida: nao-existe");
    expect(existsSync(join(sandbox.root, ".agents", "skills.distribution.json"))).toBe(false);
  });

  it("refuses an unknown provider and names the known ones", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("enable", "alfa", "--provider", "omp");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Provider desconhecido: omp");
    expect(result.stderr).toContain("claude, codex, pi");
    expect(existsSync(join(sandbox.root, ".agents", "skills.distribution.json"))).toBe(false);
  });
});

describe("skills enable e disable: argumentos e contrato inválido", () => {
  function distributionPath(): string {
    return join(sandbox.root, ".agents", "skills.distribution.json");
  }

  it("asks for the skill, the provider and rejects what it does not know", async () => {
    sandbox.writeSkill("alfa");
    sandbox.writeSkill("beta");

    const withoutSkill = await sandbox.cli("disable", "--provider", "pi");
    const withoutProvider = await sandbox.cli("disable", "alfa");
    const withoutProviderValue = await sandbox.cli("disable", "alfa", "--provider");
    const extraArgument = await sandbox.cli("disable", "alfa", "beta", "--provider", "pi");
    const unknownFlag = await sandbox.cli("enable", "alfa", "--provider", "pi", "--nada");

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
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".agents"), { recursive: true });
    writeFileSync(distributionPath(), '{"version": 1,');

    const result = await sandbox.cli("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("não é JSON válido");
    expect(readFileSync(distributionPath(), "utf8")).toBe('{"version": 1,');
  });

  it("fails when the contract speaks another version, without rewriting it", async () => {
    sandbox.writeSkill("alfa");
    mkdirSync(join(sandbox.root, ".agents"), { recursive: true });
    const otherVersion = `${JSON.stringify({ version: 2, defaults: {}, assignments: {} }, null, 2)}\n`;
    writeFileSync(distributionPath(), otherVersion);

    const result = await sandbox.cli("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("versão 2");
    expect(result.stderr).toContain("versão 1");
    expect(readFileSync(distributionPath(), "utf8")).toBe(otherVersion);
  });

  it("refuses to run outside the repository root", async () => {
    const result = await sandbox.cli("disable", "alfa", "--provider", "pi");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Não encontrei .agents/skills");
  });

  it("reports the decision as JSON when asked", async () => {
    sandbox.writeSkill("alfa");

    const result = await sandbox.cli("disable", "alfa", "--provider", "pi", "--json");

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
