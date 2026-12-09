import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli } from "./cli";

let repo: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "skills-pi-sync-"));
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

function definition(name: string): string {
  return `---\nname: ${name}\ndescription: Descrição de ${name}.\n---\n\n# ${name}\n`;
}

function writeSkill(name: string): void {
  const directory = join(repo, ".agents/skills", name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "SKILL.md"), definition(name));
  mkdirSync(join(directory, "agents"), { recursive: true });
  writeFileSync(
    join(directory, "agents", "openai.yaml"),
    `interface:\n  display_name: "${name}"\n  short_description: "Skill ${name} do repositório"\n  default_prompt: "Use $${name} para a tarefa"\n`,
  );
}

/** Escreve o settings de projeto do Pi com o texto exato que o teste quer garantir. */
function writeSettings(text: string): void {
  mkdirSync(join(repo, ".pi"), { recursive: true });
  writeFileSync(settingsPath(), text);
}

/** Desliga skills na distribuição sem passar pelo CLI: o contrato é só um arquivo. */
function contract(assignments: Record<string, Record<string, boolean>>): void {
  mkdirSync(join(repo, ".agents"), { recursive: true });
  writeFileSync(
    join(repo, ".agents/skills.distribution.json"),
    `${JSON.stringify(
      {
        version: 1,
        defaults: { claude: true, codex: true, pi: true },
        assignments,
      },
      null,
      2,
    )}\n`,
  );
}

function settingsPath(): string {
  return join(repo, ".pi", "settings.json");
}

function settingsText(): string {
  return readFileSync(settingsPath(), "utf8");
}

function settings(): Record<string, unknown> {
  return JSON.parse(settingsText()) as Record<string, unknown>;
}

describe("skills sync: padrões do Pi em .pi/settings.json", () => {
  it("writes an exclusion pattern for a skill the distribution disables for pi", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n  "theme": "omarchy-system"\n}\n');

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(".pi/settings.json");
    expect(result.stdout).toContain("desligada");
    expect(result.stdout).toContain("beta");
    expect(settings()).toEqual({ theme: "omarchy-system", skills: ["!beta"] });
    // O resto do arquivo continua byte a byte como estava: nada de reescrever o JSON.
    expect(settingsText()).toBe(
      '{\n  "theme": "omarchy-system",\n  "skills": [\n    "!beta"\n  ]\n}\n',
    );
  });

  it("does not change the settings on a second run", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n  "theme": "omarchy-system"\n}\n');
    await skills("sync");
    const before = settingsText();

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("0 desligadas");
    expect(result.stdout).toContain("1 inalterada");
    expect(settingsText()).toBe(before);
  });

  it("removes the pattern when the distribution gives the skill back to pi", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    writeSkill("gama");
    contract({ beta: { pi: false }, gama: { pi: false } });
    writeSettings('{\n  "theme": "omarchy-system"\n}\n');
    await skills("sync");
    contract({ beta: { pi: false } });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 religada");
    expect(result.stdout).toContain("gama");
    expect(settingsText()).toBe(
      '{\n  "theme": "omarchy-system",\n  "skills": [\n    "!beta"\n  ]\n}\n',
    );
  });

  it("creates the settings only when there is something to disable", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    mkdirSync(join(repo, ".agents"), { recursive: true });

    const untouched = await skills("sync");

    expect(untouched.code).toBe(0);
    expect(untouched.stdout).toContain("o arquivo não foi criado");
    expect(existsSync(settingsPath())).toBe(false);

    contract({ beta: { pi: false } });
    const created = await skills("sync");

    expect(created.code).toBe(0);
    expect(created.stdout).toContain("1 desligada");
    expect(settingsText()).toBe('{\n  "skills": [\n    "!beta"\n  ]\n}\n');
  });

  it("keeps the formatting, the other keys and the array style of a hand written settings", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings(
      '{\n    "model": "x",\n    "skills": ["!bug-*", "./extra"],\n    "theme": "y"\n}\n',
    );

    const result = await skills("sync", "--json");

    expect(result.code).toBe(0);
    expect(settingsText()).toBe(
      '{\n    "model": "x",\n    "skills": ["!bug-*", "./extra", "!beta"],\n    "theme": "y"\n}\n',
    );
    expect(JSON.parse(result.stdout).pi.preserved).toEqual(["!bug-*", "./extra"]);
  });

  it("keeps a multi line array multi line, reusing the indentation of the file", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n    "skills": [\n        "!bug-*"\n    ]\n}\n');

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(settingsText()).toBe('{\n    "skills": [\n        "!bug-*",\n        "!beta"\n    ]\n}\n');
  });

  it("keeps a pattern it does not manage, even when the name is not in the inventory", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n  "skills": [\n    "!fantasma",\n    "-skills/alfa"\n  ]\n}\n');

    const result = await skills("sync", "--json");

    expect(result.code).toBe(0);
    expect(settingsText()).toBe(
      '{\n  "skills": [\n    "!fantasma",\n    "-skills/alfa",\n    "!beta"\n  ]\n}\n',
    );
    expect(JSON.parse(result.stdout).pi.preserved).toEqual(["!fantasma", "-skills/alfa"]);
  });

  it("lists the preserved overrides in the human output", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: true } });
    writeSettings('{\n  "skills": [\n    "!bug-*",\n    "./extra"\n  ]\n}\n');

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preservado");
    expect(result.stdout).toContain("!bug-*");
    // Caminho simples não esconde skill nenhuma: fica no --json, não na saída humana.
    expect(result.stdout).not.toContain("./extra");
  });

  it("only writes patterns for skills of this repository and says why", async () => {
    writeSkill("alfa");
    contract({ fantasma: { pi: false } });
    mkdirSync(join(repo, ".agents"), { recursive: true });

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(existsSync(settingsPath())).toBe(false);
    expect(result.stdout).toContain("fantasma");
    expect(result.stdout).toContain("não alcança skill de usuário nem de pacote");
  });

  it("refuses to overwrite a settings that is not valid JSON", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    writeSettings('{\n  "theme": "x",\n');

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".pi/settings.json");
    expect(result.stderr).toContain("não é JSON válido");
    expect(settingsText()).toBe('{\n  "theme": "x",\n');
    // O plano do settings vem antes de qualquer escrita: nem os links do Claude saíram.
    expect(existsSync(join(repo, ".claude", "skills"))).toBe(false);
  });

  it("refuses a settings whose skills is not a list of texts", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    writeSettings('{\n  "skills": {\n    "alfa": false\n  }\n}\n');

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('"skills" precisa ser uma lista de textos');
    expect(settingsText()).toBe('{\n  "skills": {\n    "alfa": false\n  }\n}\n');
  });

  it("refuses to write when .pi is not a real directory", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    mkdirSync(join(repo, "fora"), { recursive: true });
    symlinkSync(join(repo, "fora"), join(repo, ".pi"), "dir");

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".pi");
    expect(readdirSync(join(repo, "fora"))).toEqual([]);
  });

  it("writes nothing with --dry-run and previews the patterns", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n  "theme": "omarchy-system"\n}\n');

    const result = await skills("sync", "--dry-run");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("desligaria");
    expect(result.stdout).toContain("simulação, nada foi escrito");
    expect(settingsText()).toBe('{\n  "theme": "omarchy-system"\n}\n');
  });

  it("fails when a stronger setting pattern reactivates a skill the distribution disabled", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });
    writeSettings('{\n  "skills": [\n    "+skills/beta"\n  ]\n}\n');

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflito");
    expect(result.stdout).toContain("+skills/beta");
    expect(settingsText()).toBe(
      '{\n  "skills": [\n    "+skills/beta",\n    "!beta"\n  ]\n}\n',
    );
  });

  it("keeps an empty list when the last pattern goes away", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    await skills("sync");
    contract({});

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(settingsText()).toBe('{\n  "skills": []\n}\n');
  });

  it("inserts the key in an empty settings object", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    writeSettings("{}\n");

    const result = await skills("sync");

    expect(result.code).toBe(0);
    expect(settingsText()).toBe('{\n  "skills": [\n    "!alfa"\n  ]\n}\n');
  });

  it("refuses to write through a symbolic link in place of the settings", async () => {
    writeSkill("alfa");
    contract({ alfa: { pi: false } });
    mkdirSync(join(repo, ".pi"), { recursive: true });
    writeFileSync(join(repo, "settings-real.json"), '{\n  "theme": "x"\n}\n');
    symlinkSync(join(repo, "settings-real.json"), settingsPath());

    const result = await skills("sync");

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(".pi/settings.json");
    expect(result.stderr).toContain("link");
    expect(readFileSync(join(repo, "settings-real.json"), "utf8")).toBe('{\n  "theme": "x"\n}\n');
  });

  it("leaves the pi context in sync with the settings it wrote", async () => {
    writeSkill("alfa");
    writeSkill("beta");
    contract({ beta: { pi: false } });

    const synced = await skills("sync");
    const context = await skills("context", "--provider", "pi", "--json");

    expect(synced.code).toBe(0);
    expect(context.code).toBe(0);
    const pi = JSON.parse(context.stdout).providers[0];
    expect(pi.visible.map((skill: { name: string }) => skill.name)).toEqual(["alfa"]);
    expect(pi.hidden.map((skill: { name: string }) => skill.name)).toEqual(["beta"]);
    expect(pi.hidden[0].reasons).toContainEqual({
      code: "desligada",
      detail: 'desligada por padrão de .pi/settings.json ("!beta")',
    });
    const codes = [...pi.visible, ...pi.hidden].flatMap((skill: { reasons: { code: string }[] }) =>
      skill.reasons.map((reason) => reason.code),
    );
    expect(codes).not.toContain("fora-de-sincronia");
  });
});
